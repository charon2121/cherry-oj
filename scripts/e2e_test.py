"""验证故障回归不会绕过断言，也不会在启动失败时遗留临时环境。"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

import e2e
import restore_drill


class RecoveryTest(unittest.TestCase):
    def test_optimized_python_cannot_report_success(self) -> None:
        result = subprocess.run([sys.executable, "-O", e2e.__file__, "--preflight"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("PYTHONOPTIMIZE", result.stderr)

    def test_partial_start_still_cleans_its_own_project_and_propagates_cleanup_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            projects: list[str] = []

            def run(cmd: list[str], *, env: dict[str, str], **kwargs: Any) -> subprocess.CompletedProcess[bytes]:
                if cmd[:2] == ["docker", "compose"]:
                    project = cmd[cmd.index("-p") + 1]
                    self.assertTrue(project.startswith("cherry-dev-"))
                    self.assertNotEqual(env["MONOLITH_NODE_TOKEN"], "other")
                    self.assertEqual(cmd[cmd.index("--env-file") + 1], os.devnull)
                    if "up" in cmd:
                        projects.append(project)
                        raise subprocess.CalledProcessError(1, cmd)
                    if "down" in cmd:
                        self.assertEqual(projects, [project])
                        self.assertIn("--volumes", cmd)
                        raise subprocess.CalledProcessError(2, cmd)
                return subprocess.CompletedProcess(cmd, 0, stdout=b"")

            with (
                patch.dict(os.environ, {"COMPOSE_PROJECT_NAME": "other", "MONOLITH_NODE_TOKEN": "other"}),
                patch.object(restore_drill, "snapshot"),
                patch.object(restore_drill, "local_port", return_value=15174),
                patch("subprocess.run", side_effect=run),
                self.assertRaises(subprocess.CalledProcessError) as error,
                e2e.isolated(root / "trial", "judge:test"),
            ):
                self.fail("启动失败不应进入测试")
            self.assertEqual(error.exception.returncode, 2)
            self.assertEqual(len(projects), 1)
