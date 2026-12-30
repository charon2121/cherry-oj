"""验证统一环境配置的解析、服务分发、脱敏与实际 Compose 合并结果。"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import dev
import dev_services
import runtime_config
from dev_services import environment
from runtime_config import JUDGE_ENV, PORTS, ROOT, SCHEMA, RuntimeConfig, load_config
from server_config import SERVER_KEYS


class RuntimeConfigTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "test.env"

    def load(self, text: str) -> RuntimeConfig:
        self.path.write_text(text)
        return load_config(self.path)

    def test_only_missing_implicit_file_uses_defaults_and_selected_file_wins(self) -> None:
        with patch.object(runtime_config, "DEFAULT_FILE", self.path), patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().compose(), {})
            self.assertEqual(load_config().local_ports(), {"DEV_PORT": "5174", "CHERRY_SERVER_PORT": "9080"})
            os.environ["CHERRY_CONFIG"] = str(self.path)
            with self.assertRaises(FileNotFoundError):
                load_config()
            os.environ["JUDGE_QUEUE_SIZE"] = "64"
            self.load("JUDGE_QUEUE_SIZE=32")
            self.assertEqual(load_config().compose(), {"JUDGE_QUEUE_SIZE": "32"})
            self.assertEqual(load_config(ROOT / ".env.example").compose()["JUDGE_QUEUE_SIZE"], "8")
            del os.environ["CHERRY_CONFIG"]
            self.assertEqual(load_config().compose(), {"JUDGE_QUEUE_SIZE": "64"})

    def test_local_judge_supports_the_whole_development_catalog(self) -> None:
        key = "CHERRY_OJ_JUDGE_NODE_LANGUAGES"
        languages = "cpp,c,java,pypy"
        self.assertEqual(self.load(f"{key}={languages}").compose()[key], languages)
        self.assertEqual(load_config(ROOT / ".env.example").compose()[key], languages)

    def test_duplicate_unknown_empty_and_secret_values_are_rejected_without_echo(self) -> None:
        for raw in ('{}', '{"version":1}', 'CHERRY_WEB_PORT=8888', 'JUDGE_PORT=5051\nJUDGE_PORT=5051',
                    'JUDGE_CPUS=NaN', 'JUDGE_PORT=', 'CHERRY_SUBMISSION_ACCEPTING=1',
                    'CHERRY_CUSTOM_RUN_ENABLED=$SECRET', 'CHERRY_SERVER_NODE_TOKEN=private-data',
                    'CHERRY_AGENT_SANDBOX_ENABLED=true', 'JVM_MAX_HEAP=512m\\nprivate-data',
                    'DEV_PORT="$(touch private-data)"', 'DEV_ORIGIN=http://private-data@x.localhost:5174',
                    'NATIVE_NODE_1_ID=x\nNATIVE_NODE_1_CONTROL_URL=http://user:private-data@127.0.0.1:80'):
            with self.subTest(raw=raw), self.assertRaises(ValueError) as error:
                self.load(raw)
            self.assertNotIn("private-data", str(error.exception))
        self.path.write_bytes(b"DEV_PORT=\xff")
        with self.assertRaisesRegex(ValueError, "UTF-8"):
            load_config(self.path)

    def test_script_reads_agent_concurrency_but_drops_legacy_credentials(self) -> None:
        home = self.path.parent / "dev"
        self.path.write_text("CHERRY_AGENT_PARALLELISM=4")
        source = {"CHERRY_AGENT_PARALLELISM": "7", "CHERRY_AGENT_OPENAI_API_KEY": "unused-secret"}
        with patch.dict(os.environ, source, clear=True), patch.object(runtime_config, "DEFAULT_FILE", self.path), \
                patch("dev.HOME", home), patch("dev.SETTINGS", home / "settings.json"), patch("dev.os.umask"), \
                patch("dev.require_local_docker"), patch("dev.require_free_port"), patch("dev.subprocess.run"), \
                patch("dev.Development.compose", return_value=""), patch("dev.Development.start"), \
                patch("dev.Development.initialize", autospec=True) as initialize, \
                patch("sys.argv", ["dev.py", "init", "--built"]):
            self.assertEqual(dev.main(), 0)
            stack = initialize.call_args.args[0]
            self.assertEqual(stack.env["CHERRY_AGENT_PARALLELISM"], "7")
            self.assertNotIn("unused-secret", stack.runtime_stamp())
            self.assertTrue(set(source).isdisjoint(os.environ))

    def test_judge_boundaries_and_port_conflicts(self) -> None:
        for key, invalid in {
            "JUDGE_PARALLELISM": ("false", 0, 257), "JUDGE_QUEUE_SIZE": ("true", -1, 1025),
            "ENGINE_LOG_LEVEL": ("trace", ""), "CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL": ("0s", "61s", "10"),
            "JUDGE_PORT": (0, 65536, 8080, 5174, 9080), "JUDGE_CPUS": (0, 0.001, "false", "1e1"),
            "JUDGE_MEMORY_LIMIT": (-1, 1024), "JUDGE_PIDS_LIMIT": (0, "0x11"),
            "JUDGE_STORE_SIZE": ("63m", "256MB", "3g"), "JUDGE_WORKSPACE_SIZE": ("0g", "999999999999g"),
            "CHERRY_OJ_JUDGE_NODE_LANGUAGES": ("c,c", "c,", "python", ""),
            "JVM_MAX_HEAP": ("0m", "-Xmx1g", "1G"), "JVM_PROCESSORS": (0, 257),
            "SERVER_HEALTH_RETRIES": (0, -2), "JUDGE_HEALTH_TIMEOUT": ("1", "0s"),
        }.items():
            for value in invalid:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    self.load(f"{key}={value}")
        with self.assertRaises(ValueError):
            self.load("DEV_PORT=5123\nCHERRY_SERVER_PORT=5123")
        self.load("JUDGE_PARALLELISM=256\nJUDGE_QUEUE_SIZE=1024\nCHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL=1m")

    def test_native_inherits_only_shared_capacity_and_validates_all_nodes(self) -> None:
        config = load_config(ROOT / "config/linux.env.example")
        self.assertEqual(config.node("judge-a")["parallelism"], 2)
        self.assertEqual(config.node("judge-b")["parallelism"], 4)
        self.assertEqual(config.node("judge-b")["logLevel"], "INFO")
        with self.assertRaisesRegex(ValueError, "judge-b.*parallelism"):
            self.load("NATIVE_NODE_2_ID=judge-b\nNATIVE_NODE_2_PARALLELISM=257")
        default = self.load("NATIVE_NODE_1_ID=linux").node("linux")
        self.assertEqual((default["parallelism"], default["queueSize"], default["heartbeatInterval"]), (1, 4, "10s"))
        for value in ("NATIVE_NODE_2_ID=b", "NATIVE_NODE_2_ID=b\nNATIVE_NODE_2_QUEUE_SIZE=0",
                      "NATIVE_NODE_2_ID=node/1", "NATIVE_NODE_2_ID=a", "NATIVE_NODE_2_QUEUE_SIZE=5",
                      "NATIVE_NODE_1_LANGUAGES=c", "DEV_PORT=4567", "CHERRY_OJ_JUDGE_NODE_LANGUAGES=c",
                      "NATIVE_NODE_2_ID=b\nNATIVE_NODE_2_ADVERTISE_URL=https://127.0.0.1:15051",
                      "NATIVE_NODE_1_CONTROL_URL=http://127.0.0.1:15051", "JUDGE_STORE_SIZE=512m"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.load("NATIVE_NODE_1_ID=a\n" + value)
        for url in ("http://127.0.0.1:70000", "http://127.0.0.1:0", "http://127.0.0.1:81/path",
                    "http://127.0.0.1:18084", "http://127.0.0.1:18080",
                    "http://0.0.0.0:8080", "https://example.com:443", "http://127.0.0.1:80?a=1"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.load(f"NATIVE_NODE_1_ID=a\nNATIVE_NODE_1_ADVERTISE_URL={url}")
        with self.assertRaises(ValueError):
            config.compose()
        with self.assertRaises(ValueError):
            config.local_ports()

    def test_preview_and_systemd_export_never_include_process_credentials(self) -> None:
        path = ROOT / "config/linux.env.example"
        for command in ("show", "server-env", "check"):
            output = io.StringIO()
            with patch.dict(os.environ, {"CHERRY_SERVER_NODE_TOKEN": "private-value"}), redirect_stdout(output), \
                    patch("sys.argv", ["runtime_config.py", command, "--config", str(path)]):
                self.assertEqual(runtime_config.main(), 0)
            self.assertNotIn("private-value", output.getvalue())
            if command == "server-env":
                self.assertEqual(output.getvalue().splitlines(),
                                 ["CHERRY_CUSTOM_RUN_MAX_CONCURRENCY=2", "CHERRY_JUDGE_NODE_LEASE_DURATION=35s"])

    def test_workspace_never_imports_root_or_standalone_identity(self) -> None:
        config = self.load(
            "# 本机信息\n DEV_PORT = '15175'   # 本机端口\nJVM_MAX_HEAP=768m\n"
            'JVM_PROCESSORS="3"\nDEV_ORIGIN=http://existing.localhost:${DEV_PORT:-5174}\n'
            "JUDGE_NODE_ID=judge-x\nJUDGE_TESTDATA_VOLUME=existing-data\n"
            "CHERRY_OJ_JUDGE_NODE_ID=other\nCOMPOSE_PROJECT_NAME=other\nJUDGE_STORE_SIZE=384m\n"
        )
        self.assertEqual(config.runtime["DEV_ORIGIN"], "http://existing.localhost:15175")
        self.assertEqual(config.jvm_options(), ["-XX:ActiveProcessorCount=3", "-Xmx768m"])
        self.assertEqual(config.judge["storeBytes"], 384 << 20)
        self.assertTrue(set(config.compose()).isdisjoint(runtime_config.IDENTITY_KEYS))
        judge = environment("judge", config, {"CHERRY_TEST_DATA_ROOT": "/local/assets"})
        self.assertEqual(judge["JUDGE_NODE_ID"], "judge-x")
        self.assertEqual(judge["JUDGE_TESTDATA_VOLUME"], "existing-data")
        self.assertNotIn("JVM_MAX_HEAP", judge)
        self.assertNotIn("COMPOSE_PROJECT_NAME", judge)
        for bad in ("", "1", "private", "65536", "8888\nDEV_PORT=5000"):
            with self.assertRaises(ValueError):
                self.load(f"DEV_PORT={bad}\nCHERRY_SERVER_PORT=9111")
        with self.assertRaises(ValueError):
            self.load("DEV_ORIGIN=http://existing.localhost:5100")
        for ref in ("${DEV_PORT}", "${DEV_PORT:-5174}"):
            with self.assertRaises(ValueError):
                self.load(f"DEV_ORIGIN=http://old.localhost:{ref}\nDEV_PORT=5188")
        self.assertEqual(self.load("DEV_ORIGIN=http://old.localhost:${DEV_PORT:-5174}").runtime["DEV_ORIGIN"],
                         "http://old.localhost:5174")
        for project in ("old_project", "a" * 65):
            with self.assertRaisesRegex(ValueError, "COMPOSE_PROJECT_NAME"):
                self.load(f"COMPOSE_PROJECT_NAME={project}")
            self.load(f"COMPOSE_PROJECT_NAME={project}\nDEV_ORIGIN=http://old.localhost:5174\n"
                      "CHERRY_OJ_JUDGE_NODE_ID=existing")

    def test_split_launchers_share_port_path_and_token_once(self) -> None:
        config = self.load("DEV_PORT=5190\nCHERRY_CUSTOM_RUN_ENABLED=false\nCHERRY_SERVER_PORT=9088\n"
                           "JUDGE_PORT=4055\nJUDGE_PARALLELISM=3")
        source = {"CHERRY_SERVER_NODE_TOKEN": "local-test", "CHERRY_SERVER_TEST_DATA_ROOT": "/srv/test",
                  "CHERRY_SERVER_AUTHORING_BINARY": "/opt/build", "CHERRY_SERVER_DB_PASSWORD": "private",
                  "JUDGE_CONTROL_PLANE_URL": "http://old", "JUDGE_REVEAL_EXPECTED": "true",
                  "CHERRY_AGENT_KEY_FILE": "/private/key", "CHERRY_SERVER_FILES_ROOT": "/private/files",
                  "CHERRY_AGENT_OPENAI_API_KEY": "old-key",
                  "CHERRY_AGENT_SANDBOX_ENABLED": "true", "JUDGE_BIND_ADDRESS": "0.0.0.0"}
        server, judge, web = (environment(key, config, source) for key in ("server", "judge", "web"))
        self.assertEqual(server["SERVER_PORT"], "9088")
        self.assertEqual(web["CHERRY_WEB_ORIGIN"], server["CHERRY_WEB_ORIGIN"])
        self.assertEqual(web["CHERRY_WEB_ORIGIN"], "http://cherry.localhost:5190")
        self.assertEqual(server["CHERRY_CUSTOM_RUN_ENABLED"], "false")
        self.assertEqual(server["CHERRY_AGENT_SANDBOX_ENABLED"], "false")
        self.assertEqual(server["CHERRY_AGENT_KEY_FILE"], "/private/key")
        self.assertEqual(server["CHERRY_SERVER_FILES_ROOT"], "/private/files")
        for env in (server, judge, web):
            self.assertNotIn("old-key", env.values())
        for env in (judge, web):
            self.assertNotIn("/private/key", env.values())
            self.assertNotIn("/private/files", env.values())
        for key in ("JUDGE_CONTROL_PLANE_URL", "JUDGE_REVEAL_EXPECTED", "JUDGE_BIND_ADDRESS"):
            self.assertNotIn(key, judge)
        self.assertEqual(server["CHERRY_SERVER_AUTHORING_JUDGE_URL"], "http://127.0.0.1:4055")
        self.assertEqual(judge["CHERRY_JUDGE_CONTROL_TOKEN"], server["CHERRY_SERVER_NODE_TOKEN"])
        self.assertEqual(judge["CHERRY_TEST_DATA_ROOT"], server["CHERRY_SERVER_TEST_DATA_ROOT"])
        self.assertEqual(judge["JUDGE_PORT"], "4055")
        self.assertEqual(judge["JUDGE_PARALLELISM"], "3")
        self.assertEqual(web["CHERRY_SERVER_PORT"], judge["CHERRY_SERVER_PORT"])
        self.assertNotIn("private", judge.values())
        self.assertNotIn("local-test", web.values())
        for key in ("CHERRY_JUDGE_CONTROL_TOKEN", "CHERRY_TEST_DATA_ROOT"):
            with self.assertRaises(ValueError):
                environment("judge", config, source | {key: "conflict"})

    def test_standalone_judge_down_targets_only_the_judge_project(self) -> None:
        for explicit in (True, False):
            argv = ["dev_services.py", "judge", "down"]
            if explicit:
                self.path.write_text("JUDGE_PORT=5200")
                argv.extend(["--config", str(self.path)])
            with self.subTest(explicit=explicit), patch("sys.argv", argv), \
                    patch.dict(os.environ, {"CHERRY_TEST_DATA_ROOT": "/assets"}, clear=True), \
                    patch.object(runtime_config, "DEFAULT_FILE", self.path.parent / "absent"), \
                    patch("os.chdir") as chdir, patch("os.execvpe") as execute:
                dev_services.main()
                chdir.assert_called_once_with(ROOT)
                self.assertEqual(execute.call_args.args[1], [
                    "docker", "compose", "--env-file", os.devnull, "--project-directory", ".",
                    "-f", "scripts/compose.judge.yaml", "down",
                ])
                self.assertEqual(execute.call_args.args[2].get("JUDGE_PORT"), "5200" if explicit else None)

    def test_every_managed_key_has_a_consumer(self) -> None:
        self.assertEqual(set(JUDGE_ENV), set(SCHEMA["properties"]["judge"]["properties"]))
        catalog = json.loads((ROOT / "contracts/languages.json").read_text())["languages"]
        allowed = SCHEMA["properties"]["judge"]["properties"]["languages"]["items"]["enum"]
        self.assertLessEqual(set(allowed), set(catalog))
        overlay = (ROOT / "scripts/compose.monolith.yaml").read_text()
        compose = (ROOT / "scripts/compose.judge.yaml").read_text()
        example = (ROOT / ".env.example").read_text()
        documented = set(re.findall(r"^(?:# )?([A-Z][A-Z0-9_]*)=", example, re.M))
        source = (ROOT / "compose.yaml").read_text()
        prebuilt = (ROOT / "deploy/docker/compose.yaml").read_text()
        scripts = overlay + compose
        for template in (source, prebuilt, scripts):
            for key in set(SERVER_KEYS) - set(PORTS):
                self.assertIn(f"\n      {key}:\n", template)
            for name in JUDGE_ENV.values():
                self.assertIn("${" + name + ":-", template)
        self.assertTrue(set(SERVER_KEYS) <= documented)
        required = set(re.findall(r"\$\{([A-Z][A-Z0-9_]*)", source)) | set(SERVER_KEYS) | runtime_config.STANDALONE_KEYS
        self.assertEqual(documented, required)
        # 防止脚本工作区回退旧判题快照时把容量后缀传给只接受整数字节的进程。
        defaults = re.findall(r"\$\{JUDGE_STORE_SIZE:-(\d+)\}", compose)
        size = load_config(ROOT / ".env.example").judge["storeBytes"]
        self.assertEqual(defaults, [str(size), str(size)])

    def test_development_proxy_covers_server_caps(self) -> None:
        text = (ROOT / "scripts/dev-nginx.conf").read_text()
        fields = SCHEMA["properties"]["server"]["properties"]
        body = int(re.search(r"client_max_body_size (\d+)m;", text)[1]) << 20
        timeout = int(re.search(r"proxy_read_timeout (\d+)s;", text)[1])
        for key in ("CHERRY_TEST_DATA_MAX_REQUEST_SIZE", "CHERRY_PROBLEM_PACKAGE_MAX_SIZE"):
            self.assertGreaterEqual(body, fields[key]["x-maxBytes"])
        self.assertGreater(timeout, fields["CHERRY_JUDGE_TIMEOUT"]["x-maxSeconds"])
        self.assertGreaterEqual(timeout, 210)  # 自测协议规定的代理下限

    @unittest.skipUnless(shutil.which("docker"), "无 Docker CLI 时只运行静态映射检查")
    def test_actual_compose_config_keeps_addresses_and_boundaries_in_sync(self) -> None:
        if subprocess.run(["docker", "compose", "version"], capture_output=True).returncode:
            self.skipTest("未安装 Docker Compose")
        config = self.load(
            "CHERRY_CUSTOM_RUN_ENABLED=false\nCHERRY_JUDGE_TIMEOUT=4m\nJUDGE_PORT=5058\n"
            "JUDGE_PARALLELISM=3\nJUDGE_QUEUE_SIZE=6\nCHERRY_OJ_JUDGE_NODE_LANGUAGES=cpp,c\n"
            "CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL=5s\nJUDGE_MEMORY_LIMIT=2g\nJUDGE_CPUS=1.5\n"
            "JUDGE_PIDS_LIMIT=560\nJVM_MAX_HEAP=768m\nJUDGE_STORE_SIZE=384m\nCHERRY_AGENT_PARALLELISM=3"
        )
        with patch.dict(os.environ, {"CHERRY_AGENT_SANDBOX_ENABLED": "true", "JUDGE_PORT": "22"}):
            stack = dev.workspace(dev.settings(15194, None))
            stack.configure(config)
            services = json.loads(stack.compose("config", "--format", "json", capture=True))["services"]
        server = services["server"]["environment"]
        judge = services["judge"]["environment"]
        self.assertEqual(Path(services["judge"]["build"]["context"]), ROOT / "apps/judge-engine")
        self.assertIn(str(ROOT / ".local/dev/monolith/server.jar"), [
            volume["source"] for volume in services["server"]["volumes"] if volume["type"] == "bind"
        ])
        self.assertEqual(server["CHERRY_CUSTOM_RUN_ENABLED"], "false")
        self.assertEqual(server["CHERRY_JUDGE_TIMEOUT"], "4m")
        self.assertIsNone(server.get("CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE"))
        self.assertEqual(server["CHERRY_AGENT_SANDBOX_ENABLED"], "false")
        self.assertEqual(server["CHERRY_AGENT_KEY_FILE"], "/var/lib/cherry-agent/agent.key")
        self.assertEqual({key for key in server if key.startswith("CHERRY_AGENT_")},
                         {"CHERRY_AGENT_KEY_FILE", "CHERRY_AGENT_SANDBOX_ENABLED", "CHERRY_AGENT_PARALLELISM"})
        self.assertEqual(server["CHERRY_AGENT_PARALLELISM"], "3")
        self.assertIn("-Xmx768m", services["server"]["entrypoint"])
        self.assertEqual(judge["CHERRY_OJ_EXECUTION_STORE_MAX_TOTAL_BYTES"], str(384 << 20))
        self.assertIn("size=" + str(384 << 20), services["judge"]["tmpfs"][0])
        self.assertEqual(server["CHERRY_SERVER_FILES_ROOT"], "/var/lib/cherry-files")
        for source, target in (("agent-keys", "/var/lib/cherry-agent"), ("private-files", "/var/lib/cherry-files")):
            mounts = [(name, volume["type"], volume["target"]) for name, service in services.items()
                      for volume in service.get("volumes", []) if volume.get("source") == source]
            self.assertEqual(mounts, [("server", "volume", target)])
        self.assertEqual(server["CHERRY_SERVER_AUTHORING_JUDGE_URL"], "http://127.0.0.1:5058")
        self.assertEqual(server["CHERRY_SERVER_NODE_TOKEN"], judge["CHERRY_OJ_JUDGE_NODE_CONTROL_TOKEN"])
        self.assertEqual(judge["CHERRY_OJ_JUDGE_NODE_ADVERTISE_URL"], server["CHERRY_SERVER_AUTHORING_JUDGE_URL"])
        self.assertEqual(judge["CHERRY_OJ_JUDGE_HTTP_ADDR"], "127.0.0.1:5058")
        self.assertIn("http://127.0.0.1:5058/version", services["judge"]["healthcheck"]["test"])
        self.assertEqual(judge["CHERRY_OJ_EXECUTION_PARALLELISM"], "3")
        self.assertEqual(judge["CHERRY_OJ_EXECUTION_QUEUE_SIZE"], "6")
        self.assertEqual(judge["CHERRY_OJ_JUDGE_NODE_LANGUAGES"], "cpp,c")
        self.assertEqual(judge["CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL"], "5s")
        self.assertEqual(int(services["judge"]["mem_limit"]), 2147483648)
        self.assertFalse(services["judge"].get("ports"))
        self.assertTrue(set(server).isdisjoint(judge))
        self.assertNotIn(stack.config["MONOLITH_NODE_TOKEN"], stack.runtime_stamp())
