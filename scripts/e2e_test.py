"""验证故障回归不会绕过断言，也不会在启动失败时遗留临时环境。"""

from __future__ import annotations

import io
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from typing import Any
from unittest.mock import patch

import e2e


class RecoveryTest(unittest.TestCase):
    def test_optimized_python_cannot_report_success(self) -> None:
        result = subprocess.run([sys.executable, "-O", e2e.__file__, "--preflight"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("PYTHONOPTIMIZE", result.stderr)

    def test_partial_start_still_cleans_its_own_project_and_propagates_cleanup_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            output = root / "output"
            output.mkdir()
            for service in e2e.SERVICES:
                jar = root / f"apps/server/{service}-service/target/{service}-service-0.0.1-SNAPSHOT.jar"
                jar.parent.mkdir(parents=True)
                jar.write_bytes(b"jar")

            projects: list[str] = []

            def run(cmd: list[str], *, env: dict[str, str], **kwargs: Any) -> subprocess.CompletedProcess[bytes]:
                if cmd[:2] == ["docker", "compose"]:
                    project = cmd[cmd.index("-p") + 1]
                    self.assertTrue(project.startswith("cherry-e2e-"))
                    self.assertEqual(env["JUDGE_TESTDATA_VOLUME"], project + "-testdata")
                    self.assertNotEqual(env["CHERRY_JUDGE_CONTROL_TOKEN"], "other")
                    self.assertEqual(cmd[cmd.index("--env-file") + 1], os.devnull)
                    if "up" in cmd:
                        projects.append(project)
                        (output / "service-identity").mkdir()
                        (output / "service-identity/key").touch()
                        raise subprocess.CalledProcessError(1, cmd)
                    if "down" in cmd:
                        self.assertEqual(projects, [project])
                        self.assertIn("-v", cmd)
                        raise subprocess.CalledProcessError(2, cmd)
                return subprocess.CompletedProcess(cmd, 0, stdout=b"judge:test\n")

            foreign = {"COMPOSE_PROJECT_NAME": "other", "JUDGE_TESTDATA_VOLUME": "other", "CHERRY_JUDGE_CONTROL_TOKEN": "other"}
            ports = {key: port for port, key in enumerate((*e2e.SERVICES, "mysql", "redis", "kafka", "judge", "web"), 18001)}
            with (
                patch.dict(os.environ, foreign),
                patch.object(e2e, "ROOT", root),
                patch.object(e2e, "free_ports", return_value=ports),
                patch("e2e.tempfile.mkdtemp", return_value=str(output)),
                patch("e2e.subprocess.run", side_effect=run),
                patch("sys.argv", ["e2e.py", "--judge-image", "judge:test"]),
                redirect_stdout(io.StringIO()) as log,
            ):
                with self.assertRaises(subprocess.CalledProcessError) as error:
                    e2e.main()
            self.assertEqual(error.exception.returncode, 2)
            self.assertNotIn("E2E PASS", log.getvalue())
            self.assertFalse((output / "service-identity").exists())
            self.assertFalse((output / "applications").exists())
