#!/usr/bin/env python3
"""校验环境配置，预览非敏感参数，为开发启动和原生节点渲染提供同一份输入。"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from server_config import SCHEMA, duration_seconds, validate_integer, validate_server


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_FILE = ROOT / ".local/runtime.json"
CONTRACTS = ROOT / "contracts"
REGISTRATION = json.loads((CONTRACTS / "judge-node.schema.json").read_text(encoding="utf-8"))[
    "$defs"]["Registration"]["properties"]
PORTS = ("CHERRY_WEB_PORT", "CHERRY_SERVER_PORT")
LOCAL_NODE = {"JUDGE_NODE_LANGUAGES": "cpp,c,java", "JUDGE_HEARTBEAT_INTERVAL": "3s"}
JUDGE_ENV = {
    "parallelism": "SANDBOX_PARALLELISM", "queueSize": "SANDBOX_QUEUE_SIZE",
    "heartbeatInterval": "JUDGE_HEARTBEAT_INTERVAL", "languages": "JUDGE_NODE_LANGUAGES",
    "logLevel": "ENGINE_LOG_LEVEL", "cpus": "JUDGE_CPUS", "memoryBytes": "JUDGE_MEMORY_LIMIT",
    "pidsLimit": "JUDGE_PIDS_LIMIT", "port": "JUDGE_PORT",
}


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("环境配置含重复字段")
    return result


def _object(raw: object, fields: dict[str, Any], name: str) -> dict[str, Any]:
    if not isinstance(raw, dict) or raw.keys() - fields.keys():
        raise ValueError(f"{name} 须为只含允许字段的对象，请核对拼写，密钥须单独注入")
    return raw


def _capacity(values: dict[str, Any]) -> None:
    for key in ("parallelism", "queueSize"):
        if key in values:
            validate_integer(key, values[key], REGISTRATION[key])
    if "heartbeatInterval" in values:
        if duration_seconds(values["heartbeatInterval"]) > SCHEMA["$defs"]["heartbeat"]["x-maxSeconds"]:
            raise ValueError("heartbeatInterval 不能超过 60s")


def _local_judge(values: dict[str, Any]) -> None:
    fields = SCHEMA["properties"]["judge"]["properties"]
    for key in ("memoryBytes", "pidsLimit"):
        if key in values:
            validate_integer(key, values[key], fields[key])
    if "port" in values:
        validate_integer("judge.port", values["port"], SCHEMA["$defs"]["localPort"])
        if values["port"] == 8080:
            raise ValueError("judge.port 与开发容器内的 Java 端口 8080 冲突")
    if "cpus" in values:
        cpus = values["cpus"]
        spec = fields["cpus"]
        if (type(cpus) not in (int, float) or not spec["minimum"] <= cpus <= spec["maximum"]
                or round(cpus, 2) != cpus):
            raise ValueError("judge.cpus 须为 0.01 至 256 之间的数，最多两位小数")
    if "logLevel" in values and values["logLevel"] not in fields["logLevel"]["enum"]:
        raise ValueError("judge.logLevel 无效")
    if "languages" in values:
        languages = values["languages"]
        catalog = fields["languages"]["items"]["enum"]
        if (not isinstance(languages, list) or not languages
                or any(not isinstance(lang, str) or lang not in catalog for lang in languages)
                or len(set(languages)) != len(languages)):
            raise ValueError("judge.languages 只能选择开发镜像中的语言（" + "、".join(catalog) + "），不可重复或为空")


def _nodes(nodes: dict[str, Any], judge: dict[str, Any]) -> dict[str, dict[str, Any]]:
    fields = SCHEMA["properties"]["nodes"]["additionalProperties"]["properties"]
    defaults = {key: field["default"] for key, field in fields.items() if "default" in field}
    # 原生并发绑定系统账号和 box 数，不能继承本地 Compose 的默认容量。
    base = dict(parallelism=1, queueSize=4, heartbeatInterval="10s") | defaults | judge
    endpoints: set[str] = set()
    result = {}
    for name, raw in nodes.items():
        if not re.fullmatch(REGISTRATION["nodeId"]["pattern"], name):
            raise ValueError("nodes 中的节点编号不符合注册协议")
        item = base | _object(raw, fields, "nodes 下的节点")
        _capacity(item)
        for key in ("controlUrl", "advertiseUrl"):
            url = item[key]
            if (not isinstance(url, str) or not re.fullmatch(SCHEMA["$defs"]["loopback"]["pattern"], url)
                    or int(url.rsplit(":", 1)[1]) > 65535):
                raise ValueError(f"nodes.{name}.{key} 须为带有效端口的 127.0.0.1 HTTP(S) 回环地址")
        port = item["advertiseUrl"].rsplit(":", 1)[1]
        if port in endpoints or port in ("18084", "18080"):
            raise ValueError("advertiseUrl 端口与其他节点或应用服务冲突，请核对回访隧道")
        if item["controlUrl"].endswith(":15051"):
            raise ValueError("controlUrl 端口与本机判题服务冲突")
        endpoints.add(port)
        result[name] = item
    return result


def default_ports() -> dict[str, str]:
    ports = {}
    for line in (ROOT / "ports.env").read_text().splitlines():
        key, _, value = line.partition("=")
        if key not in PORTS:
            continue
        if key in ports or not re.fullmatch(r"[1-9][0-9]{3,4}", value):
            raise ValueError(f"ports.env 的 {key} 端口错误或重复")
        validate_integer(key, int(value), SCHEMA["$defs"]["localPort"])
        ports[key] = value
    if set(ports) != set(PORTS):
        raise ValueError("ports.env 缺少本地 Web 或单体端口")
    return ports


@dataclass(frozen=True)
class RuntimeConfig:
    server: dict[str, str]
    judge: dict[str, Any]
    nodes: dict[str, dict[str, Any]]
    selected: bool = True

    def node(self, node_id: str) -> dict[str, Any]:
        if node_id not in self.nodes:
            raise ValueError("找不到指定原生节点，请检查配置中的 nodes")
        return self.nodes[node_id]

    def spring(self) -> dict[str, str]:
        return {key: value for key, value in self.server.items() if key not in PORTS}

    def local_ports(self) -> dict[str, str]:
        if self.nodes:
            raise ValueError("含原生节点的配置不能用于启动本地开发环境")
        return default_ports() | {key: self.server[key] for key in PORTS if key in self.server}

    def compose(self) -> dict[str, str]:
        if self.nodes:
            raise ValueError("不能将原生节点配置传给开发容器")
        return {JUDGE_ENV[key]: ",".join(value) if key == "languages" else str(value)
                for key, value in self.judge.items()}

    def preview(self) -> dict[str, Any]:
        if self.nodes:
            return {"server": self.spring(), "nodes": self.nodes}
        return {"server": self.spring(), "splitPorts": self.local_ports(),
                "judge": LOCAL_NODE | self.compose(), "agentSandbox": False}


def load_config(path: Path | None = None) -> RuntimeConfig:
    if path is None and "CHERRY_CONFIG" in os.environ:
        path = Path(os.environ["CHERRY_CONFIG"])
    if path is None and not DEFAULT_FILE.exists() and not DEFAULT_FILE.is_symlink():
        default_ports()
        return RuntimeConfig({}, {}, {}, selected=False)
    src = path or DEFAULT_FILE
    try:
        raw = json.loads(src.read_text(encoding="utf-8"), object_pairs_hook=_unique)
    except json.JSONDecodeError as error:
        raise ValueError(f"环境配置 JSON 格式错误，第 {error.lineno} 行第 {error.colno} 列") from None
    except (RecursionError, UnicodeError):
        raise ValueError("环境配置须为有效的 UTF-8 JSON") from None
    fields = SCHEMA["properties"]
    raw = _object(raw, fields, "环境配置")
    if type(raw.get("version")) is not int or raw["version"] != fields["version"]["const"]:
        raise ValueError("环境配置 version 必须为整数 1")
    server = validate_server(raw.get("server", {}))
    judge = _object(raw.get("judge", {}), fields["judge"]["properties"], "judge")
    nodes = raw.get("nodes", {})
    if not isinstance(nodes, dict):
        raise ValueError("nodes 须为按节点编号索引的对象")
    _capacity(judge)
    if nodes:
        allowed = SCHEMA["then"]["properties"]["judge"]["propertyNames"]["enum"]
        if any(key in server for key in PORTS) or judge.keys() - set(allowed):
            raise ValueError("原生配置不接受开发端口、语言和容器参数，语言由工具链决定")
        return RuntimeConfig(server, judge, _nodes(nodes, judge))
    _local_judge(judge)
    config = RuntimeConfig(server, judge, {})
    if len({*config.local_ports().values(), str(judge.get("port", 5051))}) != 3:
        raise ValueError("本地 Web、单体与判题端口不能重复")
    return config


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "show", "server-env"))
    parser.add_argument("--config", type=Path, help="非敏感配置文件，默认读取 .local/runtime.json")
    args = parser.parse_args()
    config = load_config(args.config)
    if args.action == "show":
        print(json.dumps(config.preview(), indent=2, ensure_ascii=False))
    elif args.action == "server-env":
        if not config.nodes:
            parser.error("仅原生部署配置可导出服务端环境变量")
        for key, value in sorted(config.spring().items()):
            print(f"{key}={value}")
    else:
        target = f"{len(config.nodes)} 台原生节点" if config.nodes else "本地开发"
        print(f"环境配置检查通过（{target}）")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError) as error:
        sys.exit(f"环境配置错误，{error}")
