#!/usr/bin/env python3
"""分开启动 Java、Compose 判题节点或 Vite 时使用同一套本机端口与配置。"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from dev_build import JUDGE_COMPOSE
from env_file import JUDGE_PORT, runtime_spec
from runtime_config import ROOT, STANDALONE_KEYS, RuntimeConfig, load_config
from server_config import SERVER_KEYS


def _shared(env: dict[str, str], first: str, second: str) -> str:
    if env.get(first) and env.get(second) and env[first] != env[second]:
        raise ValueError(f"{first} 和 {second} 不一致，共用值只需提供一次")
    return env.get(first) or env.get(second, "")


def environment(service: str, config: RuntimeConfig, source: dict[str, str]) -> dict[str, str]:
    ports = config.local_ports()
    origin = f"http://cherry.localhost:{ports['DEV_PORT']}"
    # Docker 和 Vite 不再自行读取根 .env。不同项目的凭据、节点和卷名不能随终端传递。
    env = {key: value for key, value in source.items()
           if not key.startswith(("CHERRY_", "MONOLITH_", "DB_ROOT_PASSWORD", "JUDGE_", "SANDBOX_",
                                  "ENGINE_", "COMPOSE_", "DEV_", "JVM_")) and not runtime_spec(key)}
    if service == "web":
        return env | ports | {"CHERRY_WEB_ORIGIN": origin}
    token = _shared(source, "CHERRY_SERVER_NODE_TOKEN", "CHERRY_JUDGE_CONTROL_TOKEN")
    root = _shared(source, "CHERRY_SERVER_TEST_DATA_ROOT", "CHERRY_TEST_DATA_ROOT")
    if service == "judge":
        if not root or not root.startswith("/"):
            raise ValueError("请设置 CHERRY_SERVER_TEST_DATA_ROOT 或 CHERRY_TEST_DATA_ROOT 为测试数据绝对路径")
        env.update(CHERRY_TEST_DATA_ROOT=root, CHERRY_SERVER_PORT=ports["CHERRY_SERVER_PORT"])
        if token:
            env["CHERRY_JUDGE_CONTROL_TOKEN"] = token
        env.update({key: value for key, value in config.runtime.items()
                    if key in STANDALONE_KEYS or key.startswith("JUDGE_")})
        return env | config.judge_env()
    if service != "server":
        raise ValueError("未知开发服务")
    # Java 沿用终端的基础设施连接与凭据，业务参数统一来自已校验的配置。
    env.update({key: value for key, value in source.items()
                if key.startswith("CHERRY_") and key not in SERVER_KEYS
                and key not in {"CHERRY_CONFIG", "CHERRY_SERVER_AUTHORING_JUDGE_URL"}
                and not key.startswith(("CHERRY_AGENT_", "CHERRY_OJ_"))})
    if "CHERRY_AGENT_KEY_FILE" in source:
        env["CHERRY_AGENT_KEY_FILE"] = source["CHERRY_AGENT_KEY_FILE"]
    env.update(config.spring())
    env.update(SERVER_PORT=ports["CHERRY_SERVER_PORT"], CHERRY_WEB_ORIGIN=origin,
               CHERRY_AGENT_SANDBOX_ENABLED="false")
    if token:
        env["CHERRY_SERVER_NODE_TOKEN"] = token
    if root:
        env["CHERRY_SERVER_TEST_DATA_ROOT"] = root
    if source.get("CHERRY_SERVER_AUTHORING_BINARY"):
        env["CHERRY_SERVER_AUTHORING_JUDGE_URL"] = f"http://127.0.0.1:{config.judge.get('port', JUDGE_PORT)}"
    return env


def main() -> int:
    if len(sys.argv) < 2:
        raise ValueError("请选择 server、judge 或 web")
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    parser.add_argument("service", choices=("server", "web", "judge"))
    parser.add_argument("--config", type=Path)
    options, args = parser.parse_known_args()
    service = options.service
    config = load_config(options.config)
    env = environment(service, config, dict(os.environ))
    if service == "judge":
        command = ["docker", "compose", "--env-file", os.devnull, "--project-directory", ".", "-f", JUDGE_COMPOSE,
                   *(args or ["up", "-d", "--build", "--wait"])]
        os.chdir(ROOT)
    elif service == "server":
        command = ["java", *config.jvm_options(), "-jar", "cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar", *args]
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
