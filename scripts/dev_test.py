"""验证开发工作区隔离、启动前置条件和整栈 ZIP 夹具。"""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
import urllib.error
import zipfile
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import MagicMock, patch

import dev


class DevelopmentTest(unittest.TestCase):
    def setUp(self) -> None:
        # 用户自己的 .local/runtime.json 和模型配置不参与开发脚本测试。
        runtime = patch("dev.load_config", return_value=dev.RuntimeConfig({}, {}, {}, selected=False))
        runtime.start()
        self.addCleanup(runtime.stop)
        environment = patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        for key in dev.AUTHORING_ENV:
            os.environ.pop(key, None)

    def test_workspace_check_excludes_node_fault_injection(self) -> None:
        origin = dev.settings(15174, None)["DEV_ORIGIN"]
        with patch("dev.subprocess.run") as browser:
            dev.check(origin)
        browser.assert_called_once()
        self.assertEqual(browser.call_args.args[0][-1], "live-stack.spec.ts")
        self.assertEqual(browser.call_args.kwargs["env"]["CHERRY_LIVE_ORIGIN"], origin)

    def test_fresh_init_only_uses_the_monolith(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, patch.object(dev, "HOME", Path(tmp)), \
                patch.object(dev, "SETTINGS", Path(tmp) / "settings.json"), patch("dev.os.umask"), \
                patch("dev.require_local_docker"), patch("dev.require_free_port"), patch("dev.subprocess.run"), \
                patch("dev.Development.compose", return_value=""), \
                patch("dev.Development.initialize") as initialize, patch("dev.Development.start") as start, \
                patch("sys.argv", ["dev.py", "init", "--port", "15812", "--built"]):
            self.assertEqual(dev.main(), 0)
            initialize.assert_called_once()
            start.assert_called_once()
            config = json.loads(dev.SETTINGS.read_text())
            stack = dev.workspace(config)
            self.assertIsInstance(stack, dev.Development)
            self.assertEqual(stack.database, "cherry_server")
            self.assertEqual(stack.config["DEV_PORT"], "15812")
            self.assertEqual({key for key in config if key.startswith("DB_")}, {"DB_ROOT_PASSWORD"})
            self.assertEqual({key for key in config if key.startswith("MONOLITH_")},
                             {"MONOLITH_DB_PASSWORD", "MONOLITH_RABBIT_PASSWORD", "MONOLITH_NODE_TOKEN"})
            self.assertTrue({"DEV_CLUSTER", "CHERRY_JUDGE_CONTROL_TOKEN", "JUDGE_CONTROL_PLANE_URL",
                             "JUDGE_ADVERTISE_URL"}.isdisjoint(config))
        with self.assertRaisesRegex(ValueError, "旧工作区"):
            dev.workspace({"DEV_CLUSTER": "legacy"})

    def test_monolith_compose_does_not_load_the_five_service_overlay(self) -> None:
        config = dev.settings(5174, None)
        stack = dev.workspace({**config, "DEV_CLUSTER": "legacy", "DB_PROBLEM_PASSWORD": "unused",
                               "MONOLITH_STREAM_PASSWORD": "unused"})
        self.assertEqual(stack.env, dev.workspace(config).env)
        with patch("dev.subprocess.run") as run:
            stack.compose("config", "--services")
        command = run.call_args.args[0]
        overlays = [command[i + 1] for i, arg in enumerate(command) if arg == "-f"]
        self.assertEqual(overlays, ["scripts/compose.judge.yaml", "scripts/compose.monolith.yaml"])
        self.assertEqual(command[command.index("--project-directory") + 1], ".")
        self.assertEqual(run.call_args.kwargs["cwd"], stack.root)

    def test_only_authoring_credentials_reach_server_start_and_are_never_saved(self) -> None:
        credentials = dict(zip(dev.AUTHORING_ENV, ("proposal-model", "isolated-proposal-key")))
        inherited = {"CHERRY_AGENT_SANDBOX_ENABLED": "true", "CHERRY_AGENT_KEY_FILE": "/external/key",
                     "CHERRY_AGENT_OPENAI_API_KEY": "unused-secret"}
        with tempfile.TemporaryDirectory() as directory, patch("dev.HOME", Path(directory)), \
                patch("dev.SETTINGS", Path(directory) / "settings.json"), patch("dev.os.umask"), \
                patch.dict(os.environ, credentials | inherited), \
                patch("dev.require_local_docker"), patch("dev.require_free_port"), patch("dev.subprocess.run") as run, \
                patch("dev.Development.initialize", autospec=True) as initialize, \
                patch("dev.Development.start"), patch("sys.argv", ["dev.py", "init", "--built"]):
            run.return_value.stdout = ""
            self.assertEqual(dev.main(), 0)
            stack = initialize.call_args.args[0]
            self.assertTrue(set(credentials | inherited).isdisjoint(os.environ))
            self.assertTrue(set(credentials | inherited).isdisjoint(json.loads(dev.SETTINGS.read_text())))
            for args in (("ps",), ("up", "mysql"), ("up", "server"), ("up", "judge", "web")):
                stack.compose(*args)
                env = run.call_args.kwargs["env"]
                self.assertTrue(set(inherited).isdisjoint(env))
                available = {key: env[key] for key in credentials if key in env}
                self.assertEqual(available, credentials if "server" in args or "judge" in args else {})

    def test_partial_monolith_config_never_starts_legacy_or_recreates_passwords(self) -> None:
        config = dev.settings(5174, None)
        for key in ("DEV_BACKEND", *dev.MONOLITH_SECRETS):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "配置损坏"):
                dev.workspace({k: v for k, v in config.items() if k != key})
        with self.assertRaises(ValueError):
            dev.workspace({**config, "MONOLITH_DB_PASSWORD": "'" * 43})

    def test_monolith_requires_subscribers_for_every_contract_queue(self) -> None:
        stack = dev.workspace(dev.settings(5174, None))
        contract = json.loads((dev.ROOT / "contracts/task-message.schema.json").read_text())
        queues = contract["x-transport"]["routingKeys"].values()
        healthy = "\n".join(f"{queue}\t1" for queue in queues)
        with patch.object(stack, "compose", side_effect=["name consumers\nother 1", healthy]), \
                patch("dev.time.sleep") as sleep:
            stack.wait_subscriptions()
            sleep.assert_called_once()
        with patch.object(stack, "compose", return_value=healthy.replace("\t1", "\t0", 1)), \
                patch("dev.time.monotonic", side_effect=[0, 46]), self.assertRaisesRegex(RuntimeError, "缺少消费者"):
            stack.wait_subscriptions()

    def test_missing_monolith_snapshot_does_not_start_containers(self) -> None:
        with tempfile.TemporaryDirectory() as root, patch("dev.subprocess.run") as run:
            stack = dev.Development(dev.settings(5174, None), root=Path(root))
            with self.assertRaisesRegex(RuntimeError, "缺少"):
                stack.start()
            run.assert_not_called()

    def test_isolates_credentials_project_and_browser_origin(self) -> None:
        first = dev.settings(15174, None)
        second = dev.settings(15174, None)
        for key in ("DEV_ORIGIN", "COMPOSE_PROJECT_NAME", "DEV_JUDGE_IMAGE", "MONOLITH_NODE_TOKEN"):
            self.assertNotEqual(first[key], second[key])
        self.assertEqual(first["DEV_ORIGIN"], f"http://{first['COMPOSE_PROJECT_NAME']}.localhost:15174")
        with patch.dict(os.environ, {"JUDGE_TESTDATA_VOLUME": "production", "COMPOSE_PROJECT_NAME": "other"}):
            stack = dev.Development(first)
        self.assertNotIn("JUDGE_TESTDATA_VOLUME", stack.env)
        self.assertEqual(stack.env["COMPOSE_PROJECT_NAME"], first["COMPOSE_PROJECT_NAME"])
        for port in (0, 1023, 65536):
            with self.assertRaises(ValueError):
                dev.settings(port, None)

    def test_no_mount_or_bootstrap_with_incomplete_build(self) -> None:
        with tempfile.TemporaryDirectory() as temp, patch.object(dev, "ROOT", Path(temp)), \
                patch.object(dev, "HOME", Path(temp)), patch("dev.subprocess.run") as run:
            stack = dev.Development(dev.settings(5174, None))
            with self.assertRaisesRegex(RuntimeError, "缺少"):
                stack.initialize()
            with self.assertRaisesRegex(RuntimeError, "缺少"):
                stack.start()
            run.assert_not_called()

    def test_rejects_foreign_project_and_origin(self) -> None:
        for key in ("DEV_ORIGIN", "COMPOSE_PROJECT_NAME", "JUDGE_NODE_ID"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                dev.Development({**dev.settings(5174, None), key: "foreign"})

    def test_cold_start_rechecks_node_and_retries_only_transient_errors(self) -> None:
        stack = dev.Development(dev.settings(5174, None))
        opener = MagicMock()
        opener.open.side_effect = [
            TimeoutError(), urllib.error.HTTPError("/", 504, "Timeout", {}, None),
            io.BytesIO(b'{"data":{"items":[]}}'),
        ]
        with patch("dev.urllib.request.build_opener", return_value=opener), patch("dev.time.sleep"), \
                patch.object(stack, "sql", side_effect=["0", "1", "1", "1", "1"]):
            stack.wait_ready()
            self.assertEqual(opener.open.call_count, 3)
            opener.open.side_effect = urllib.error.HTTPError("/", 403, "Forbidden", {}, None)
            with self.assertRaises(urllib.error.HTTPError):
                stack.wait_ready()

    def test_clean_or_incomplete_rebuild_does_not_destroy_previous_app(self) -> None:
        with tempfile.TemporaryDirectory() as temp, patch.object(dev, "ROOT", Path(temp)), \
                patch.object(dev, "HOME", Path(temp)):
            jar = dev.ROOT / "apps/server/cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar"
            jar.parent.mkdir(parents=True)
            jar.write_bytes(b"jar")
            nginx = dev.ROOT / "scripts/dev-nginx.conf"
            nginx.parent.mkdir()
            nginx.write_text("server")
            stack = dev.Development(dev.settings(15174, None))
            def compile_program(cmd, **kwargs):
                Path(cmd[cmd.index("-o") + 1]).write_bytes(b"go")
            with patch("dev.subprocess.check_output", return_value=b'{"arch":"amd64","os":"linux"}'), \
                    patch("dev.subprocess.run", side_effect=compile_program):
                page = dev.ROOT / "apps/web/dist/index.html"
                page.parent.mkdir(parents=True)
                page.write_text("first")
                dev.snapshot(stack)
                page.unlink()
                with self.assertRaises(RuntimeError):
                    dev.snapshot(stack)
                self.assertEqual((dev.HOME / "monolith/web/index.html").read_text(), "first")
                page.write_text("second")
                dev.snapshot(stack)
                self.assertEqual((dev.HOME / "monolith/web/index.html").read_text(), "second")

    def test_browser_uses_python_zipfile_permissions(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "cases.zip"
            dev.write_cases(path)
            with zipfile.ZipFile(path) as archive:
                self.assertEqual(len(archive.namelist()), 14)
                for item in archive.infolist():
                    self.assertEqual(item.external_attr >> 16, 0o600)
                self.assertEqual(archive.read("1.out"), b"10\n")
                self.assertEqual(archive.read("6.out"), b"5000050000\n")

    def test_two_admins_only_uses_a_new_workspace(self) -> None:
        with tempfile.TemporaryDirectory() as temp, patch.object(dev, "HOME", Path(temp)), \
                patch("dev.os.umask"), patch("dev.subprocess.run") as run, redirect_stderr(io.StringIO()):
            (Path(temp) / "settings.json").write_text("{}")
            for command in ("init", "check"):
                with patch("sys.argv", ["dev.py", command, "--two-admins"]), self.assertRaises(SystemExit):
                    dev.main()
            run.assert_not_called()
        stack = dev.Development(dev.settings(15174, None))
        with patch.object(stack, "sql", return_value="") as sql, self.assertRaisesRegex(RuntimeError, "刚初始化"):
            dev.check_two_admins(stack)
        self.assertEqual(sql.call_count, 1)

    def test_browser_failure_disables_only_the_new_account_and_removes_credentials(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            stack = dev.Development(dev.settings(15174, None), root=Path(temp))
            stack.home.mkdir(parents=True)
            (stack.home / "admin-password").write_text("fixture")
            peer = "019c8e42-7f70-7000-8000-000000000002"
            with patch("dev_examples.admin_session") as session, patch("dev.secrets.token_hex", return_value="ab"), \
                    patch.object(stack, "sql", side_effect=["1", "1", "0"]) as sql, \
                    patch("dev.subprocess.run", side_effect=RuntimeError("浏览器异常")) as browser:
                admin = session.return_value.__enter__.return_value
                admin.owner = "019c8e42-7f70-7000-8000-000000000001"
                admin.request.return_value = {
                    "user": {"username": "peerab", "id": peer, "role": "USER", "passwordChangeRequired": True},
                    "temporaryPassword": "temporary-fixture",
                }
                with self.assertRaisesRegex(RuntimeError, "浏览器异常"):
                    dev.check_two_admins(stack)
                admin.request.assert_called_once_with("POST", "/api/admin/users", {"username": "peerab"}, expected=201)
                enable, disable = [call.args[0] for call in sql.call_args_list[1:]]
                self.assertIn("row_version=0", enable)
                self.assertIn("status='DISABLED'", disable)
                self.assertIn("session_version=session_version+1", disable)
                for statement in (enable, disable):
                    self.assertIn(f"id=UUID_TO_BIN('{peer}') AND username='peerab'", statement)
                env = browser.call_args.kwargs["env"]
                self.assertEqual(env["CHERRY_LIVE_PEER"], "peerab")
                self.assertNotIn("temporary-fixture", env.values())
                self.assertFalse(Path(env["CHERRY_LIVE_ZIP"]).with_name("peer-password").exists())
