#!/usr/bin/env python3
"""分开启动 Java、Compose 判题节点或 Vite 时使用同一套本机端口与配置。"""

from __future__ import annotations

import os
import sys

from dev_build import JUDGE_COMPOSE
from runtime_config import LOCAL_NODE, PORTS, ROOT, RuntimeConfig, load_config
from server_config import SERVER_KEYS


def _shared(env: dict[str, str], first: str, second: str) -> str:
    if env.get(first) and env.get(second) and env[first] != env[second]:
        raise ValueError(f"{first} 和 {second} 不一致，共用值只需提供一次")
    return env.get(first) or env.get(second, "")


def environment(service: str, config: RuntimeConfig, source: dict[str, str]) -> dict[str, str]:
    ports = config.local_ports()
    for key in PORTS:
        if not config.selected and source.get(key):
            ports[key] = source[key]
    # 开发脚本只把相应服务需要的 Cherry 配置交出去。沿用独立启动时的工具链和 Docker 环境。
    env = {k: v for k, v in source.items() if not k.startswith(("CHERRY_", "MONOLITH_", "DB_ROOT_PASSWORD"))}
    if config.selected:
        env = {k: v for k, v in env.items() if not k.startswith(("JUDGE_", "SANDBOX_", "ENGINE_", "COMPOSE_"))}
    if service == "web":
        return env | ports
    token = _shared(source, "CHERRY_SERVER_NODE_TOKEN", "CHERRY_JUDGE_CONTROL_TOKEN")
    root = _shared(source, "CHERRY_SERVER_TEST_DATA_ROOT", "CHERRY_TEST_DATA_ROOT")
    if service == "judge":
        if config.selected:
            env.update(LOCAL_NODE)
        if not root or not root.startswith("/"):
            raise ValueError("请设置 CHERRY_SERVER_TEST_DATA_ROOT 或 CHERRY_TEST_DATA_ROOT 为测试数据绝对路径")
        env.update(CHERRY_TEST_DATA_ROOT=root, CHERRY_SERVER_PORT=ports["CHERRY_SERVER_PORT"])
        if token:
            env["CHERRY_JUDGE_CONTROL_TOKEN"] = token
        return env | config.compose()
    if service != "server":
        raise ValueError("未知开发服务")
    # 连接保存在数据库，旧终端中的模型配置和凭据不再传给 Java 进程。
    env = {key: value for key, value in source.items() if not key.startswith("CHERRY_AGENT_")
           or key in ("CHERRY_AGENT_KEY_FILE", "CHERRY_AGENT_SANDBOX_ENABLED")} | ports
    if config.selected:
        env = {key: value for key, value in env.items() if key not in SERVER_KEYS}
        env.update(ports | config.spring())
        env["CHERRY_AGENT_SANDBOX_ENABLED"] = "false"
    env["SERVER_PORT"] = ports["CHERRY_SERVER_PORT"]
    if config.selected or not source.get("CHERRY_WEB_ORIGIN"):
        env["CHERRY_WEB_ORIGIN"] = f"http://cherry.localhost:{ports['CHERRY_WEB_PORT']}"
    if token:
        env["CHERRY_SERVER_NODE_TOKEN"] = token
    if root:
        env["CHERRY_SERVER_TEST_DATA_ROOT"] = root
    if config.selected and source.get("CHERRY_SERVER_AUTHORING_BINARY"):
        env["CHERRY_SERVER_AUTHORING_JUDGE_URL"] = f"http://127.0.0.1:{config.judge.get('port', 5051)}"
    return env


def main() -> int:
    if len(sys.argv) < 2:
        raise ValueError("请选择 server、judge 或 web")
    service, *args = sys.argv[1:]
    config = load_config()
    env = environment(service, config, dict(os.environ))
    if service == "judge":
        # 旧的独立 Compose 入口允许根 .env，选择环境 JSON 后不混用部署设置。
        options = ["--env-file", os.devnull] if config.selected else []
        command = ["docker", "compose", *options, "--project-directory", ".", "-f", JUDGE_COMPOSE,
                   *(args or ["up", "-d", "--build", "--wait"])]
        os.chdir(ROOT)
    elif service == "server":
        command = ["java", "-jar", "cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar", *args]
        os.chdir(ROOT / "apps/server")
    else:
        command = ["npm", "run", "dev", "--", *args]
        os.chdir(ROOT / "apps/web")
    os.execvpe(command[0], command, env)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as error:
        sys.exit(f"开发服务启动失败，{error}")
