"""验证统一环境配置的解析、服务分发、脱敏与实际 Compose 合并结果。"""

from __future__ import annotations

import io
import json
import os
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
        self.path = Path(temp.name) / "runtime.json"

    def load(self, **options: object) -> RuntimeConfig:
        self.path.write_text(json.dumps({"version": 1, **options}))
        return load_config(self.path)

    def test_only_missing_implicit_file_uses_defaults_and_selected_file_wins(self) -> None:
        with patch.object(runtime_config, "DEFAULT_FILE", self.path), patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().compose(), {})
            os.environ["CHERRY_CONFIG"] = str(self.path)
            with self.assertRaises(FileNotFoundError):
                load_config()
            self.load(judge={"queueSize": 32})
            self.assertEqual(load_config().compose(), {"SANDBOX_QUEUE_SIZE": "32"})
            self.assertEqual(load_config(ROOT / "config/local.example.json").compose()["SANDBOX_QUEUE_SIZE"], "8")

    def test_duplicate_unknown_null_secret_and_wrong_types_are_rejected_without_values(self) -> None:
        for raw in ('{}', '[]', '{"version":1,"version":1}', '{"version":1,"judge":{"port":1,"port":2}}',
                    '{"version":1,"server":null}', '{"version":1,"judge":{"cpus":NaN}}', '{"version":1.0}',
                    '{"version":1,"nodes":[]}', '{"version":true}', '{"version":1,"token":"private-data"}',
                    '{"version":1,"judge":{"allowUnsafeBackend":true}}',
                    '{"version":1,"nodes":{"one":{"controlUrl":"http://user:private-data@127.0.0.1:80"}}}'):
            self.path.write_text(raw)
            with self.subTest(raw=raw), self.assertRaises(ValueError) as error:
                load_config(self.path)
            self.assertNotIn("private-data", str(error.exception))

    def test_judge_boundaries_and_port_conflicts(self) -> None:
        for key, invalid in {
            "parallelism": (False, 0, 257), "queueSize": (True, -1, 1025), "logLevel": ("trace", ""),
            "heartbeatInterval": ("0s", "61s", "10", 2), "port": (0, 65536, 8080, 5174, 9080),
            "cpus": (0, 0.001, "2", False), "memoryBytes": (-1, 1024), "pidsLimit": (False, 0),
            "languages": ([], ["c", "c"], [None], ["missing"], ["pypy"], "cpp"),
        }.items():
            for value in invalid:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    self.load(judge={key: value})
        with self.assertRaises(ValueError):
            self.load(server={"CHERRY_WEB_PORT": 5123, "CHERRY_SERVER_PORT": 5123})
        self.load(judge={"parallelism": 256, "queueSize": 1024, "heartbeatInterval": "1m"})

    def test_native_inherits_only_shared_capacity_and_validates_all_nodes(self) -> None:
        config = load_config(ROOT / "config/linux.example.json")
        self.assertEqual(config.node("judge-a")["parallelism"], 2)
        self.assertEqual(config.node("judge-b")["parallelism"], 4)
        default = self.load(nodes={"linux": {}}).node("linux")
        self.assertEqual((default["parallelism"], default["queueSize"], default["heartbeatInterval"]), (1, 4, "10s"))
        for value in ({"nodes": {"a": {}, "b": {}}}, {"nodes": {"a": {}, "b": {"queueSize": 0}}},
                      {"nodes": {"node/1": {}}}, {"nodes": {"n": None}}, {"nodes": {"n": {"languages": ["c"]}}},
                      {"nodes": {"n": {}}, "server": {"CHERRY_WEB_PORT": 4567}},
                      {"nodes": {"n": {}}, "judge": {"languages": ["c"]}}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.load(**value)
        for url in ("http://127.0.0.1:70000", "http://127.0.0.1:0", "http://127.0.0.1:81/path",
                    "http://127.0.0.1:18084", "http://127.0.0.1:18080",
                    "http://0.0.0.0:8080", "https://example.com:443", "http://127.0.0.1:80?a=1"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.load(nodes={"a": {"advertiseUrl": url}})
        with self.assertRaises(ValueError):
            self.load(nodes={"a": {}, "b": {"advertiseUrl": "https://127.0.0.1:15051"}})
        with self.assertRaises(ValueError):
            self.load(nodes={"a": {"controlUrl": "http://127.0.0.1:15051"}})
        with self.assertRaises(ValueError):
            config.compose()
        with self.assertRaises(ValueError):
            config.local_ports()

    def test_preview_and_systemd_export_never_include_process_credentials(self) -> None:
        path = ROOT / "config/linux.example.json"
        for command in ("show", "server-env", "check"):
            output = io.StringIO()
            with patch.dict(os.environ, {"CHERRY_SERVER_NODE_TOKEN": "private-value"}), redirect_stdout(output), \
                    patch("sys.argv", ["runtime_config.py", command, "--config", str(path)]):
                self.assertEqual(runtime_config.main(), 0)
            self.assertNotIn("private-value", output.getvalue())
            if command == "server-env":
                self.assertEqual(output.getvalue().splitlines(),
                                 ["CHERRY_CUSTOM_RUN_MAX_CONCURRENCY=2", "CHERRY_JUDGE_NODE_LEASE_DURATION=35s"])

    def test_ports_file_only_contributes_two_numeric_ports(self) -> None:
        ports = self.path.parent / "ports.env"
        with patch.object(runtime_config, "ROOT", self.path.parent):
            ports.write_text("CHERRY_WEB_PORT=5510\nCHERRY_SERVER_PORT=9111\nCHERRY_SERVER_NODE_TOKEN=private")
            self.assertNotIn("private", json.dumps(self.load().preview()))
            for bad in ("", "1", "private", "65536", "8888\nCHERRY_WEB_PORT=5000"):
                ports.write_text(f"CHERRY_WEB_PORT={bad}\nCHERRY_SERVER_PORT=9111")
                with self.assertRaises(ValueError):
                    self.load()

    def test_split_launchers_share_port_path_and_token_once(self) -> None:
        config = self.load(server={"CHERRY_CUSTOM_RUN_ENABLED": False, "CHERRY_SERVER_PORT": 9088},
                           judge={"port": 4055, "parallelism": 3})
        source = {"CHERRY_SERVER_NODE_TOKEN": "local-test", "CHERRY_SERVER_TEST_DATA_ROOT": "/srv/test",
                  "CHERRY_SERVER_AUTHORING_BINARY": "/opt/build", "CHERRY_SERVER_DB_PASSWORD": "private",
                  "JUDGE_CONTROL_PLANE_URL": "http://old", "JUDGE_REVEAL_EXPECTED": "true",
                  "CHERRY_AGENT_KEY_FILE": "/private/key", "CHERRY_SERVER_FILES_ROOT": "/private/files",
                  "CHERRY_AGENT_OPENAI_API_KEY": "old-key",
                  "CHERRY_AGENT_SANDBOX_ENABLED": "true", "JUDGE_BIND_ADDRESS": "0.0.0.0"}
        server, judge, web = (environment(key, config, source) for key in ("server", "judge", "web"))
        self.assertEqual(server["SERVER_PORT"], "9088")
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
        self.assertEqual(judge["SANDBOX_PARALLELISM"], "3")
        self.assertEqual(web["CHERRY_SERVER_PORT"], judge["CHERRY_SERVER_PORT"])
        self.assertNotIn("private", judge.values())
        self.assertNotIn("local-test", web.values())
        for key in ("CHERRY_JUDGE_CONTROL_TOKEN", "CHERRY_TEST_DATA_ROOT"):
            with self.assertRaises(ValueError):
                environment("judge", config, source | {key: "conflict"})

    def test_standalone_judge_down_targets_only_the_judge_project(self) -> None:
        for selected in (True, False):
            config = RuntimeConfig({}, {}, {}, selected=selected)
            with self.subTest(selected=selected), patch("sys.argv", ["dev_services.py", "judge", "down"]), \
                    patch.dict(os.environ, {"CHERRY_TEST_DATA_ROOT": "/assets"}, clear=True), \
                    patch.object(dev_services, "load_config", return_value=config), \
                    patch("os.chdir") as chdir, patch("os.execvpe") as execute:
                dev_services.main()
                chdir.assert_called_once_with(ROOT)
                options = ["--env-file", os.devnull] if selected else []
                self.assertEqual(execute.call_args.args[1], [
                    "docker", "compose", *options, "--project-directory", ".", "-f", "scripts/compose.judge.yaml", "down",
                ])

    def test_every_managed_key_has_a_consumer(self) -> None:
        self.assertEqual(set(JUDGE_ENV), set(SCHEMA["properties"]["judge"]["properties"]))
        catalog = json.loads((ROOT / "contracts/languages.json").read_text())["languages"]
        allowed = SCHEMA["properties"]["judge"]["properties"]["languages"]["items"]["enum"]
        self.assertLessEqual(set(allowed), set(catalog))
        overlay = (ROOT / "scripts/compose.monolith.yaml").read_text()
        compose = (ROOT / "scripts/compose.judge.yaml").read_text()
        for key in set(SERVER_KEYS) - set(PORTS):
            self.assertIn(f"\n      {key}:\n", overlay)
        for name in JUDGE_ENV.values():
            self.assertIn("${" + name + ":-", compose)

    @unittest.skipUnless(shutil.which("docker"), "无 Docker CLI 时只运行静态映射检查")
    def test_actual_compose_config_keeps_addresses_and_boundaries_in_sync(self) -> None:
        if subprocess.run(["docker", "compose", "version"], capture_output=True).returncode:
            self.skipTest("未安装 Docker Compose")
        config = self.load(server={"CHERRY_CUSTOM_RUN_ENABLED": False, "CHERRY_JUDGE_TIMEOUT": "4m"},
                           judge={"port": 5058, "parallelism": 3, "queueSize": 6, "languages": ["cpp", "c"],
                                  "heartbeatInterval": "5s", "memoryBytes": 2147483648, "cpus": 1.5, "pidsLimit": 560})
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
                         {"CHERRY_AGENT_KEY_FILE", "CHERRY_AGENT_SANDBOX_ENABLED"})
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
