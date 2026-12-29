"""验证 Docker 一键启动、源码更新和重复执行不会破坏工作区。"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, call, patch

import dev
from dev_build import sources
from runtime_config import PORTS, ROOT, RuntimeConfig, load_config
from server_config import SERVER_KEYS


RUNNING = "web\nserver\njudge\nmysql\nrabbit\nsessions\n"


@unittest.skipUnless(shutil.which("docker"), "需要 Docker Compose 插件")
class LocalComposeTest(unittest.TestCase):
    def setUp(self) -> None:
        if subprocess.run(["docker", "compose", "version"], capture_output=True, timeout=15).returncode:
            self.skipTest("未安装 Docker Compose")
        # 让 Compose 自动发现 .env，同时隔离本机的站点身份和独立判题配置。
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        shutil.copyfile(dev.ROOT / "compose.yaml", self.root / "compose.yaml")

    def config(self, **values: str) -> dict:
        env = {key: os.environ[key] for key in ("HOME", "PATH") if key in os.environ}
        data = subprocess.check_output(
            ["docker", "compose", "config", "--format", "json"],
            cwd=self.root, env=env | values, timeout=30,
        )
        return json.loads(data)["services"]

    def test_root_starts_from_source_without_snapshot_or_host_credentials(self) -> None:
        services = self.config()
        self.assertEqual(set(services), set(RUNNING.split()) | {"setup"})
        for name in ("web", "server", "judge"):
            self.assertIn("build", services[name])
            self.assertEqual(services[name]["pull_policy"], "build")
        for name, service in services.items():
            self.assertTrue(all(mount["type"] == "volume" for mount in service.get("volumes", [])))
            if name != "web":
                self.assertFalse(service.get("ports"))
        self.assertEqual(services["setup"]["image"], services["server"]["image"])
        self.assertEqual(services["setup"]["network_mode"], "none")
        self.assertEqual(services["judge"]["network_mode"], "service:server")
        self.assertEqual(services["server"]["environment"]["CHERRY_AGENT_SANDBOX_ENABLED"], "false")
        self.assertEqual(services["server"]["environment"]["CHERRY_WEB_ORIGIN"], "http://cherry-local.localhost:5174")
        port, = services["web"]["ports"]
        self.assertEqual((port["host_ip"], str(port["published"])), ("127.0.0.1", "5174"))

    def test_example_matches_no_file_and_keeps_project_defaults_dynamic(self) -> None:
        defaults = self.config()
        shutil.copyfile(dev.ROOT / ".env.example", self.root / ".env")
        self.assertEqual(self.config(), defaults)
        self.assertEqual(self.config(DEV_PORT="", JUDGE_PARALLELISM="", JUDGE_MEMORY_LIMIT=""), defaults)
        site = self.config(COMPOSE_PROJECT_NAME="cherry-trial", DEV_PORT="15174")
        self.assertEqual(site["judge"]["environment"]["CHERRY_OJ_JUDGE_NODE_ID"], "cherry-trial")
        self.assertEqual(site["server"]["environment"]["CHERRY_WEB_ORIGIN"], "http://cherry-trial.localhost:15174")

    def test_local_overrides_are_scoped_to_their_services(self) -> None:
        (self.root / ".env").write_text(
            "DEV_PORT=15175\nDEV_ORIGIN=http://existing.localhost:${DEV_PORT}\n"
            "JUDGE_PARALLELISM=3\nJUDGE_QUEUE_SIZE=12\nCHERRY_OJ_JUDGE_NODE_LANGUAGES=cpp,java\n"
            "CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL=5s\nJUDGE_CPUS=2.5\nJUDGE_MEMORY_LIMIT=3g\n"
            "JUDGE_PIDS_LIMIT=800\nJUDGE_STORE_SIZE=384m\nJUDGE_WORKSPACE_SIZE=2g\n"
            "SERVER_HEALTH_RETRIES=50\nJUDGE_STOP_GRACE_PERIOD=25s\n"
            "CHERRY_AGENT_SANDBOX_ENABLED=true\nUNRELATED=ignore\n", encoding="utf-8",
        )
        services = self.config()
        self.assertEqual(str(services["web"]["ports"][0]["published"]), "15175")
        server = services["server"]
        self.assertEqual(server["environment"]["CHERRY_WEB_ORIGIN"], "http://existing.localhost:15175")
        self.assertEqual(server["environment"]["CHERRY_AGENT_SANDBOX_ENABLED"], "false")
        self.assertEqual(server["healthcheck"]["retries"], 50)
        judge = services["judge"]
        self.assertEqual(judge["environment"]["CHERRY_OJ_EXECUTION_PARALLELISM"], "3")
        self.assertEqual(judge["environment"]["CHERRY_OJ_EXECUTION_QUEUE_SIZE"], "12")
        self.assertEqual(judge["environment"]["CHERRY_OJ_JUDGE_NODE_LANGUAGES"], "cpp,java")
        self.assertEqual(judge["environment"]["CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL"], "5s")
        self.assertEqual(float(judge["cpus"]), 2.5)
        self.assertEqual(int(judge["mem_limit"]), 3 * 1024**3)
        self.assertEqual(judge["pids_limit"], 800)
        self.assertIn("noexec,size=384m", judge["tmpfs"][0])
        self.assertIn(",exec,size=2g", judge["tmpfs"][1])
        self.assertEqual(judge["stop_grace_period"], "25s")
        for service in services.values():
            self.assertNotIn("UNRELATED", service.get("environment", {}))

    def test_isolated_site_and_existing_browser_origin(self) -> None:
        site = self.config(COMPOSE_PROJECT_NAME="cherry-trial", DEV_PORT="15174")
        self.assertEqual(site["server"]["environment"]["CHERRY_WEB_ORIGIN"], "http://cherry-trial.localhost:15174")
        self.assertEqual(str(site["web"]["ports"][0]["published"]), "15174")
        origin = "http://cherry-dev-1234567890.localhost:5174"
        existing = self.config(DEV_ORIGIN=origin, CHERRY_OJ_JUDGE_NODE_ID="cherry-dev-1234567890")
        self.assertEqual(existing["server"]["environment"]["CHERRY_WEB_ORIGIN"], origin)
        self.assertEqual(existing["judge"]["environment"]["CHERRY_OJ_JUDGE_NODE_ID"], "cherry-dev-1234567890")

    def test_source_and_prebuilt_use_the_same_scoped_settings(self) -> None:
        example = (ROOT / ".env.example").read_text()
        business = set(SERVER_KEYS) - set(PORTS)
        overrides = {
            name: value for name, value in re.findall(r"^# (CHERRY_\w+)=(\S+)$", example, re.M) if name in business
        }
        self.assertEqual(set(overrides), business)
        overrides.update(CHERRY_CUSTOM_RUN_ENABLED="false", CHERRY_SUBMISSION_ACCEPTING="false",
                         CHERRY_AGENT_PARALLELISM="3", CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE="12MB")
        settings = {
            **overrides, "COMPOSE_PROJECT_NAME": "isolated", "DEV_PORT": "16121", "JUDGE_PORT": "5201",
            "CHERRY_OJ_JUDGE_NODE_ID": "temp-node", "ENGINE_LOG_LEVEL": "DEBUG",
            "JUDGE_STORE_SIZE": "384m", "JUDGE_PARALLELISM": "3", "JVM_MAX_HEAP": "768m",
            "JVM_PROCESSORS": "3", "JUDGE_HEALTH_INTERVAL": "8s", "WEB_HEALTH_RETRIES": "15",
        }
        path = self.root / ".env"
        path.write_text("".join(f"{key}={value}\n" for key, value in settings.items()))
        self.assertEqual(load_config(path).spring(), overrides)
        source = self.config()
        shutil.copyfile(ROOT / "deploy/docker/compose.yaml", self.root / "compose.yaml")
        release = self.config()
        for services in (source, release):
            server = services["server"]["environment"]
            judge = services["judge"]["environment"]
            self.assertEqual({key: server[key] for key in business}, overrides)
            self.assertEqual(server["CHERRY_WEB_ORIGIN"], "http://isolated.localhost:16121")
            self.assertEqual(server["JVM_MAX_HEAP"], "768m")
            self.assertEqual(server["JVM_PROCESSORS"], "3")
            self.assertEqual(server["CHERRY_SERVER_AUTHORING_JUDGE_URL"], "http://127.0.0.1:5201")
            self.assertEqual(judge["CHERRY_OJ_JUDGE_HTTP_ADDR"], "127.0.0.1:5201")
            self.assertEqual(judge["CHERRY_OJ_JUDGE_NODE_ADVERTISE_URL"], server["CHERRY_SERVER_AUTHORING_JUDGE_URL"])
            self.assertEqual(judge["CHERRY_OJ_LOGGING_LEVEL"], "DEBUG")
            self.assertEqual(judge["CHERRY_OJ_EXECUTION_STORE_MAX_TOTAL_BYTES"], "384m")
            self.assertIn("size=384m", services["judge"]["tmpfs"][0])
            self.assertIn("http://127.0.0.1:5201/version", services["judge"]["healthcheck"]["test"])
            self.assertIn(".erlang.cookie", services["rabbit"]["healthcheck"]["test"][1])
            for name, service in services.items():
                if name != "server":
                    self.assertTrue(business.isdisjoint(service.get("environment", {})))
        for name in source:
            for key in ("environment", "healthcheck", "ports", "tmpfs", "mem_limit", "cpus", "pids_limit"):
                with self.subTest(service=name, key=key):
                    self.assertEqual(source[name].get(key), release[name].get(key))


class DockerLaunchTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.stack = dev.Development(dev.settings(15189, None), root=self.root)
        self.stack.home.mkdir(parents=True)
        self.current = self.stack.home / "monolith"
        self.source = self.root / "apps/web/src/app.ts"
        self.source.parent.mkdir(parents=True)
        self.source.write_text("v1")

    def test_build_inputs_include_uncommitted_sources_and_exclude_local_credentials(self) -> None:
        target = self.root / "context"
        before = sources(self.root)
        for name in (".env", "password", ".local/dev/admin-password", "apps/web/.env.local",
                     "apps/server/data/cherry-server/private/agent.key",
                     "apps/server/data/cherry-server/files/123",
                     "apps/server/cherry-server/src/main/resources/application-local.yaml",
                     "apps/server/cherry-server/target/app.jar", "apps/web/node_modules/lib/index.ts"):
            file = self.root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("private")
        self.assertEqual(sources(self.root, target), before)
        self.assertEqual([p.relative_to(target) for p in target.rglob("*") if p.is_file()],
                         [self.source.relative_to(self.root)])
        self.source.write_text("v2")
        self.assertNotEqual(sources(self.root), before)
        (self.source.parent / "link.ts").symlink_to(self.root / "password")
        with self.assertRaisesRegex(ValueError, "符号链接"):
            sources(self.root)

    def test_only_development_compose_files_affect_the_snapshot(self) -> None:
        before = sources(self.root)
        (self.root / "compose.yaml").write_text("standalone")
        self.assertEqual(sources(self.root), before)
        (self.root / "scripts").mkdir()
        for name in ("compose.judge.yaml", "compose.monolith.yaml"):
            (self.root / "scripts" / name).write_text("development")
            current = sources(self.root)
            self.assertNotEqual(current, before)
            before = current

    def test_rejects_remote_docker_without_contacting_engine(self) -> None:
        with patch("dev.shutil.which", return_value="docker"), \
                patch("dev.subprocess.check_output", return_value="ssh://remote") as command, \
                patch("dev.subprocess.run") as engine, self.assertRaisesRegex(RuntimeError, "本机"):
            dev.require_local_docker()
        self.assertEqual(command.call_args.args[0][:3], ["docker", "context", "inspect"])
        engine.assert_not_called()

    def test_desktop_waits_for_linux_engine_and_never_opens_it_in_headless_mode(self) -> None:
        stopped, ready = MagicMock(returncode=1), MagicMock(returncode=0, stdout="linux\n")
        with patch("dev.subprocess.run", side_effect=[stopped, ready, stopped, ready, ready]) as run, \
                patch("dev.time.sleep") as sleep:
            dev.ensure_docker(True)
            self.assertEqual(run.call_args_list[1].args[0], ["open", "-gj", "-a", "Docker"])
            sleep.assert_called_once()
            self.assertEqual(run.call_args.args[0], ["docker", "compose", "version"])
        with patch("dev.subprocess.run", return_value=stopped) as run, self.assertRaisesRegex(RuntimeError, "连接"):
            dev.ensure_docker(False)
        run.assert_called_once()

    def test_port_check_permits_time_wait_but_still_rejects_bound_ports(self) -> None:
        with patch("dev.socket.socket") as factory:
            listener = factory.return_value.__enter__.return_value
            dev.require_free_port(15189)
            listener.setsockopt.assert_called_once_with(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind.assert_called_once_with(("127.0.0.1", 15189))
            listener.bind.side_effect = OSError("address in use")
            with self.assertRaisesRegex(RuntimeError, "15189"):
                dev.require_free_port(15189)

    def test_existing_stack_requires_both_database_and_assets_before_start(self) -> None:
        project = self.stack.config["COMPOSE_PROJECT_NAME"]
        with patch("dev.subprocess.check_output") as volumes:
            self.stack.require_storage()
            volumes.assert_not_called()
            (self.stack.home / "admin-password").write_text("first")
            for name in ("mysql-data", "target-assets"):
                volumes.return_value = project + "_" + name
                with self.assertRaisesRegex(RuntimeError, "缺少数据卷"):
                    self.stack.require_storage()
            volumes.return_value = f"{project}_mysql-data\n{project}_target-assets"
            self.stack.require_storage()
            with patch.object(self.stack, "compose") as compose:
                self.stack.prepare_storage()
                grant = next(args for args, _ in compose.call_args_list if args[0] == "run")
                self.assertIn("chmod 700 /var/lib/cherry-agent /var/lib/cherry-files", " ".join(grant))
            with self.assertRaisesRegex(RuntimeError, "agent-keys"):
                self.stack.require_storage()
            volumes.return_value += f"\n{project}_agent-keys"
            with self.assertRaisesRegex(RuntimeError, "private-files"):
                self.stack.require_storage()
            volumes.return_value += f"\n{project}_private-files"
            self.stack.require_storage()

    def test_older_workspace_can_initialize_upload_storage_once(self) -> None:
        project = self.stack.config["COMPOSE_PROJECT_NAME"]
        (self.stack.home / "agent-keys-initialized").touch()
        original = "\n".join(f"{project}_{name}" for name in ("mysql-data", "target-assets", "agent-keys"))
        with patch("dev.subprocess.check_output", return_value=original), patch.object(self.stack, "compose") as compose:
            self.stack.require_storage()
            self.stack.prepare_storage()
            grant = next(args for args, _ in compose.call_args_list if args[0] == "run")
            self.assertIn('chown "$1" /assets /var/lib/cherry-agent /var/lib/cherry-files', " ".join(grant))
            self.assertEqual(grant[-1], self.stack.config["DEV_USER"])
            with self.assertRaisesRegex(RuntimeError, "private-files"):
                self.stack.require_storage()

    def test_database_setup_only_grants_access_to_the_application_schema(self) -> None:
        with patch.object(self.stack, "compose"), patch.object(self.stack, "sql") as sql:
            self.stack.prepare_storage()
        sql.assert_called_once()
        statements = [part.strip() for part in sql.call_args.args[0].split(";")]
        self.assertEqual(sum(s.startswith("CREATE USER") for s in statements), 1)
        self.assertEqual([s for s in statements if s.startswith("GRANT")],
                         ["GRANT ALL ON cherry_server.* TO 'cherry_server'@'%'"])

    def test_port_change_retries_only_with_the_same_workspace_binding(self) -> None:
        stack = self.stack
        with patch.object(stack, "compose", side_effect=["running", "127.0.0.1:15200"]), \
                patch("dev.require_free_port") as port:
            stack.change_port("15200")
            port.assert_not_called()
            self.assertEqual(stack.config["DEV_PORT"], "15200")
            self.assertTrue(stack.env["DEV_ORIGIN"].endswith(":15200"))
        with patch.object(stack, "compose", side_effect=["running", "127.0.0.1:15200"]), \
                patch("dev.require_free_port", side_effect=RuntimeError("busy")), self.assertRaises(RuntimeError):
            stack.change_port("15201")
        self.assertEqual(stack.config["DEV_PORT"], "15200")

    def test_config_only_change_and_removal_reconcile_without_rebuilding(self) -> None:
        self.current.mkdir()
        stack = self.stack
        stack.compose = MagicMock(return_value=RUNNING)
        stack.start = MagicMock()
        stack.ready = MagicMock()
        stamp = self.current / ".runtime"
        stamp.write_text(stack.runtime_stamp())
        stack.configure(RuntimeConfig({"CHERRY_CUSTOM_RUN_ENABLED": "false"}, {"queueSize": 5}, {}))
        with patch("dev.docker_snapshot", return_value=None), patch.object(stack, "bootstrap") as bootstrap:
            dev.up(stack)
            self.assertEqual(stack.start.call_count, 1)
            dev.up(stack)
            stack.ready.assert_called_once()
            self.assertEqual(stack.start.call_count, 1)
            fresh = dev.Development(stack.config, root=self.root)
            fresh.compose = stack.compose
            fresh.start = stack.start
            dev.up(fresh)
            self.assertEqual(stack.start.call_count, 2)
            self.assertEqual(stamp.read_text(), fresh.runtime_stamp())
            bootstrap.assert_not_called()

    @staticmethod
    def stage(context: Path, stage: Path, arch: str, env: dict[str, str]) -> None:
        for name in dev.SNAPSHOT_FILES:
            if not name.startswith("toolchains/"):
                output = stage / name
                output.parent.mkdir(parents=True, exist_ok=True)
                output.write_text("binary")

    def test_first_start_repeated_launch_stop_start_and_edit(self) -> None:
        stack = self.stack
        stack.compose = MagicMock(return_value="")
        stack.prepare_storage = MagicMock()
        stack.bootstrap = MagicMock()
        stack.start = MagicMock()
        stack.ready = MagicMock()
        stack.authoring = dict(zip(dev.AUTHORING_ENV, ("fixture-model", "private")))
        with patch("dev.subprocess.check_output", return_value=b"image"), patch("dev.subprocess.run") as build, \
                patch("dev.judge_image", return_value=(b"manifest", "arm64")), patch("dev.require_free_port"), \
                patch("dev.compile_apps", side_effect=self.stage) as compile_apps:
            dev.up(stack)
            self.assertEqual(compile_apps.call_args.args[2], "arm64")
            self.assertTrue(stack.authoring.keys().isdisjoint(compile_apps.call_args.args[3]))
            self.assertTrue(stack.authoring.keys().isdisjoint(build.call_args.kwargs["env"]))
            self.assertTrue(os.access(self.current / "judge", os.X_OK))
            stack.authoring = {}
            stack.compose.return_value = RUNNING
            dev.up(stack)
            stack.ready.assert_called_once()
            stack.start.assert_called_once()
            stack.compose.return_value = ""
            dev.up(stack)
            self.assertEqual(stack.start.call_count, 2)
            compile_apps.assert_called_once()
            stack.bootstrap.assert_called_once()
            self.source.write_text("v2")
            stack.compose.return_value = RUNNING
            dev.up(stack)
            self.assertEqual(compile_apps.call_count, 2)
            self.assertEqual(stack.start.call_count, 3)
            self.assertEqual(stack.compose.call_args, call("stop", "web", "judge", "server"))

    def test_broken_upgrade_leaves_running_app_in_place_and_startup_failure_can_retry(self) -> None:
        stack = self.stack
        stack.compose = MagicMock(return_value=RUNNING)
        self.current.mkdir()
        jar = self.current / "server.jar"
        jar.write_text("previous")
        with patch("dev.subprocess.check_output", return_value=b"image"), patch("dev.subprocess.run"), \
                patch("dev.judge_image", return_value=(b"manifest", "arm64")), \
                patch("dev.compile_apps", side_effect=RuntimeError("build failed")) as compile_apps, \
                patch.object(stack, "prepare_storage"), patch.object(stack, "bootstrap"), \
                patch.object(stack, "start", side_effect=[RuntimeError("not ready"), None]):
            with self.assertRaisesRegex(RuntimeError, "build failed"):
                dev.up(stack)
            self.assertEqual(jar.read_text(), "previous")
            stack.compose.assert_called_once_with("ps", "--status", "running", "--services", capture=True)
            compile_apps.side_effect = self.stage
            with self.assertRaisesRegex(RuntimeError, "not ready"):
                dev.up(stack)
            self.assertFalse((self.current / ".source").exists())
            dev.up(stack)
            self.assertEqual((self.current / ".source").read_text(), sources(self.root))
