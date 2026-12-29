#!/usr/bin/env python3
"""校验环境配置，预览非敏感参数，为开发启动和原生节点渲染提供同一份输入。"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from env_file import DEFAULT_PORTS, JUDGE_ENV, JUDGE_FIELDS, JUDGE_PORT, PORTS, parse_env, read_env, runtime_spec
from server_config import SCHEMA, SERVER_KEYS, duration_seconds, validate_integer, validate_server


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_FILE = ROOT / ".env"
CONTRACTS = ROOT / "contracts"
REGISTRATION = json.loads((CONTRACTS / "judge-node.schema.json").read_text(encoding="utf-8"))[
    "$defs"]["Registration"]["properties"]
JVM_KEYS = {"JVM_PROCESSORS", "JVM_MAX_HEAP"}
STANDALONE_KEYS = {"JUDGE_NODE_ID", "JUDGE_TESTDATA_VOLUME"}
IDENTITY_KEYS = STANDALONE_KEYS | {"COMPOSE_PROJECT_NAME", "DEV_ORIGIN", "CHERRY_OJ_JUDGE_NODE_ID"}


def _capacity(values: dict[str, Any], node: str | None = None) -> None:
    def label(key: str) -> str:
        return f"原生节点 {node} 的 {key}" if node else JUDGE_ENV[key]

    for key in ("parallelism", "queueSize"):
        if key in values:
            validate_integer(label(key), values[key], REGISTRATION[key])
    if "heartbeatInterval" in values:
        limit = SCHEMA["$defs"]["heartbeat"]["x-maxSeconds"]
        key = label("heartbeatInterval")
        try:
            seconds = duration_seconds(values["heartbeatInterval"])
        except ValueError as error:
            raise ValueError(f"{key} {error}") from None
        if seconds > limit:
            raise ValueError(f"{key} 不能超过 {limit}s")


def _judge_settings(values: dict[str, Any]) -> None:
    fields = SCHEMA["properties"]["judge"]["properties"]
    for key in ("memoryBytes", "pidsLimit", "storeBytes", "workspaceBytes"):
        if key in values:
            validate_integer(JUDGE_ENV[key], values[key], fields[key])
    if values.get("storeBytes", 256 << 20) > values.get("memoryBytes", 2560 << 20):
        raise ValueError("JUDGE_STORE_SIZE 不得超过 JUDGE_MEMORY_LIMIT")
    if "port" in values:
        validate_integer("JUDGE_PORT", values["port"], SCHEMA["$defs"]["localPort"])
        if values["port"] == 8080:
            raise ValueError("JUDGE_PORT 与开发容器内的 Java 端口 8080 冲突")
    if "cpus" in values:
        cpus = values["cpus"]
        spec = fields["cpus"]
        if (type(cpus) not in (int, float) or not spec["minimum"] <= cpus <= spec["maximum"]
                or round(cpus, 2) != cpus):
            raise ValueError("JUDGE_CPUS 须为 0.01 至 256 之间的数，最多两位小数")
    if "logLevel" in values and values["logLevel"] not in fields["logLevel"]["enum"]:
        raise ValueError("ENGINE_LOG_LEVEL 无效")
    if "languages" in values:
        languages = values["languages"]
        catalog = fields["languages"]["items"]["enum"]
        if (not isinstance(languages, list) or not languages
                or any(not isinstance(lang, str) or lang not in catalog for lang in languages)
                or len(set(languages)) != len(languages)):
            raise ValueError("CHERRY_OJ_JUDGE_NODE_LANGUAGES 只能选择开发镜像中的语言（" + "、".join(catalog) + "），不可重复或为空")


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
        item = base | raw
        _capacity(item, name)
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


@dataclass(frozen=True)
class RuntimeConfig:
    server: dict[str, str]
    judge: dict[str, Any]
    nodes: dict[str, dict[str, Any]]
    runtime: dict[str, str] = field(default_factory=dict)

    def jvm_options(self) -> list[str]:
        flags = {"JVM_PROCESSORS": "-XX:ActiveProcessorCount=", "JVM_MAX_HEAP": "-Xmx"}
        return [prefix + self.runtime[key] for key, prefix in flags.items() if key in self.runtime]

    def node(self, node_id: str) -> dict[str, Any]:
        if node_id not in self.nodes:
            raise ValueError("找不到指定原生节点，请检查配置中的 nodes")
        return self.nodes[node_id]

    def spring(self) -> dict[str, str]:
        return {key: value for key, value in self.server.items() if key not in PORTS}

    def local_ports(self) -> dict[str, str]:
        if self.nodes:
            raise ValueError("含原生节点的配置不能用于启动本地开发环境")
        return DEFAULT_PORTS | {key: self.server[key] for key in PORTS if key in self.server}

    def compose(self) -> dict[str, str]:
        if self.nodes:
            raise ValueError("不能将原生节点配置传给开发容器")
        overrides = {key: val for key, val in self.runtime.items() if key not in IDENTITY_KEYS}
        return overrides | self.judge_env()

    def judge_env(self) -> dict[str, str]:
        return {JUDGE_ENV[key]: ",".join(value) if key == "languages" else str(value)
                for key, value in self.judge.items()}

    def preview(self) -> dict[str, Any]:
        preview = {"server": self.spring(), "runtime": self.runtime}
        if self.nodes:
            return preview | {"nodes": self.nodes}
        return preview | {"splitPorts": self.local_ports(), "judge": self.judge_env(), "agentSandbox": False}


def load_config(path: Path | None = None) -> RuntimeConfig:
    if path is None and "CHERRY_CONFIG" in os.environ:
        path = Path(os.environ["CHERRY_CONFIG"])
    src = path or DEFAULT_FILE
    selected = path is not None or src.exists() or src.is_symlink()
    inherited_port = os.environ.get("DEV_PORT") if path is None else None
    values = read_env(src, inherited_port) if selected else {}
    # 显式指定的环境是封闭的，原生部署也不继承开发终端的参数。
    if path is None and not any(key.startswith("NATIVE_NODE_") for key in values):
        values.update({key: val for key, val in os.environ.items()
                       if key in SERVER_KEYS or key in JUDGE_FIELDS or runtime_spec(key)})
    raw, judge, nodes, runtime = parse_env(values, REGISTRATION["nodeId"]["pattern"])
    server = validate_server(raw)
    _capacity(judge)
    _judge_settings(judge)
    if nodes:
        allowed = SCHEMA["then"]["properties"]["judge"]["propertyNames"]["enum"]
        if any(key in server for key in PORTS) or judge.keys() - set(allowed) or runtime.keys() - JVM_KEYS:
            raise ValueError("原生配置不接受开发端口、语言和容器参数，语言由工具链决定")
        return RuntimeConfig(server, judge, _nodes(nodes, judge), runtime=runtime)
    config = RuntimeConfig(server, judge, {}, runtime=runtime)
    if len({*config.local_ports().values(), str(judge.get("port", JUDGE_PORT))}) != 3:
        raise ValueError("本地 Web、单体与判题端口不能重复")
    return config


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "show", "server-env"))
    parser.add_argument("--config", type=Path, help="非敏感配置文件，默认读取根目录 .env")
    args = parser.parse_args()
    config = load_config(args.config)
    if args.action == "show":
        print(json.dumps(config.preview(), indent=2, ensure_ascii=False))
    elif args.action == "server-env":
        if not config.nodes:
            parser.error("仅原生部署配置可导出服务端环境变量")
        for key, value in sorted(config.spring().items()):
            print(f"{key}={value}")
        if options := config.jvm_options():
            print('JDK_JAVA_OPTIONS="' + " ".join(options) + '"')
    else:
        target = f"{len(config.nodes)} 台原生节点" if config.nodes else "本地开发"
        print(f"环境配置检查通过（{target}）")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError) as error:
        sys.exit(f"环境配置错误，{error}")
