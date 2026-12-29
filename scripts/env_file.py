"""解析 Compose 与各启动器共用的非敏感 .env 子集。永远不执行文件中的命令。"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from server_config import SCHEMA, duration_seconds, validate_integer

FIELDS = SCHEMA["properties"]
JUDGE_ENV = SCHEMA["x-judgeEnv"]
JUDGE_FIELDS = {name: field for field, name in JUDGE_ENV.items()}
NODE_FIELDS = SCHEMA["x-nodeEnv"]
PORTS = ("DEV_PORT", "CHERRY_SERVER_PORT")
DEFAULT_PORTS = {key: str(FIELDS["server"]["properties"][key]["default"]) for key in PORTS}
JUDGE_PORT = FIELDS["judge"]["properties"]["port"]["default"]


def read_env(path: Path, inherited_port: str | None = None) -> dict[str, str]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except UnicodeError:
        raise ValueError("环境配置须为 UTF-8") from None
    values = {}
    for number, line in enumerate(lines, 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        match = re.fullmatch(r"""([A-Z][A-Z0-9_]*)\s*=\s*(["']?)([^\s"'#]+)\2(?:\s+#.*)?""", line)
        if not match:
            raise ValueError(f"环境配置第 {number} 行应为 KEY=值，不可留空")
        key, quote, raw = match.groups()
        if key in values:
            raise ValueError(f"环境配置第 {number} 行存在重复字段 {key}")
        if key == "DEV_ORIGIN" and quote != "'":
            # Compose 按行展开。只允许引用终端或此前已声明的 Web 端口。
            port = inherited_port or values.get("DEV_PORT")
            raw = raw.replace("${DEV_PORT:-5174}", port or DEFAULT_PORTS["DEV_PORT"])
            if port:
                raw = raw.replace("${DEV_PORT}", port)
            elif "${DEV_PORT}" in raw:
                raise ValueError("请在 DEV_ORIGIN 之前定义 DEV_PORT")
        if "$" in raw:
            raise ValueError(f"环境配置第 {number} 行不支持变量展开")
        values[key] = raw
    return values


def _integer(key: str, raw: str) -> int:
    if not re.fullmatch("[1-9][0-9]{0,18}", raw):
        raise ValueError(f"{key} 须为正整数")
    return int(raw)


def _judge_value(key: str, field: str, raw: str) -> Any:
    if field in ("parallelism", "queueSize", "port", "pidsLimit"):
        return _integer(key, raw)
    if field == "languages":
        return raw.split(",")
    if field == "cpus":
        if not re.fullmatch(r"(0|[1-9][0-9]{0,2})(\.[0-9]{1,2})?", raw):
            raise ValueError(f"{key} 须为正数，最多两位小数")
        return float(raw)
    if field.endswith("Bytes"):
        match = re.fullmatch("([1-9][0-9]{0,18})([kmg]?)", raw)
        if not match:
            raise ValueError(f"{key} 须为字节数，或正整数加 k、m、g")
        return int(match[1]) * 1024 ** {"": 0, "k": 1, "m": 2, "g": 3}[match[2]]
    return raw


def runtime_spec(key: str) -> dict | None:
    spec = FIELDS["runtime"]
    if key in spec["properties"]:
        return spec["properties"][key]
    for pattern, field in spec["patternProperties"].items():
        if re.fullmatch(pattern, key):
            return field
    return None


def _validate_runtime(key: str, raw: str, spec: dict, node_pattern: str) -> None:
    if spec.get("type") == "integer":
        validate_integer(key, _integer(key, raw), spec)
    elif spec.get("$ref") == "#/$defs/duration":
        try:
            duration_seconds(raw)
        except ValueError as error:
            raise ValueError(f"{key} {error}") from None
    elif not re.fullmatch(spec.get("pattern", node_pattern), raw):
        raise ValueError(f"{key} 格式错误")


def parse_env(values: dict[str, str], node_pattern: str) -> tuple[dict, dict, dict, dict]:
    server, judge, groups, runtime = {}, {}, {}, {}
    for key, raw in values.items():
        if key in FIELDS["server"]["properties"]:
            spec = FIELDS["server"]["properties"][key]
            if spec.get("type") == "integer" or key in PORTS:
                server[key] = _integer(key, raw)
            elif spec.get("type") == "boolean":
                if raw not in ("true", "false"):
                    raise ValueError(f"{key} 只能为 true 或 false")
                server[key] = raw == "true"
            else:
                server[key] = raw
        elif key in JUDGE_FIELDS:
            field = JUDGE_FIELDS[key]
            judge[field] = _judge_value(key, field, raw)
        elif (match := re.fullmatch(r"NATIVE_NODE_([1-9][0-9]*)_(.+)", key)) and match[2] in NODE_FIELDS:
            field = NODE_FIELDS[match[2]]
            groups.setdefault(match[1], {})[field] = _judge_value(key, field, raw)
        elif spec := runtime_spec(key):
            if key == "DEV_ORIGIN":
                port = values.get("DEV_PORT", DEFAULT_PORTS["DEV_PORT"])
                if not raw.endswith(":" + port):
                    raise ValueError("DEV_ORIGIN 的端口须与 DEV_PORT 一致")
            _validate_runtime(key, raw, spec, node_pattern)
            runtime[key] = raw
        else:
            raise ValueError(f"不支持的配置项 {key}，请核对拼写，凭据须单独注入")
    nodes = {}
    for number, fields in groups.items():
        name = fields.pop("id", None)
        if not name or name in nodes:
            raise ValueError(f"NATIVE_NODE_{number}_ID 缺失或与其他节点重复")
        nodes[name] = fields
    if project := runtime.get("COMPOSE_PROJECT_NAME"):
        if "DEV_ORIGIN" not in runtime and not re.fullmatch("[a-z0-9][a-z0-9-]{0,62}", project):
            raise ValueError("COMPOSE_PROJECT_NAME 无法生成本机站点，请改用短名称或指定 DEV_ORIGIN")
        if "CHERRY_OJ_JUDGE_NODE_ID" not in runtime and not re.fullmatch(node_pattern, project):
            raise ValueError("COMPOSE_PROJECT_NAME 无法生成节点编号，请指定 CHERRY_OJ_JUDGE_NODE_ID")
    return server, judge, nodes, runtime
