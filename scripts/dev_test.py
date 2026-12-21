"""验证开发工作区隔离、启动前置条件和整栈 ZIP 夹具。"""

from __future__ import annotations

import io
import os
import tempfile
import unittest
import urllib.error
import zipfile
from pathlib import Path
from unittest.mock import MagicMock, patch

import dev


class DevelopmentTest(unittest.TestCase):
    def test_isolates_credentials_project_and_browser_origin(self) -> None:
        first = dev.settings(15174, None)
        second = dev.settings(15174, None)
        for key in ("DEV_ORIGIN", "COMPOSE_PROJECT_NAME", "DEV_JUDGE_IMAGE", "CHERRY_JUDGE_CONTROL_TOKEN"):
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
            for name in dev.SERVICES:
                target = dev.ROOT / f"apps/server/{name}-service/target"
                target.mkdir(parents=True)
                (target / f"{name}-service-0.0.1-SNAPSHOT.jar").write_bytes(b"jar")
            page = dev.ROOT / "apps/web/dist/index.html"
            page.parent.mkdir(parents=True)
            page.write_text("first")
            dev.snapshot()
            page.unlink()
            with self.assertRaises(RuntimeError):
                dev.snapshot()
            self.assertEqual((dev.HOME / "app/web/index.html").read_text(), "first")
            page.write_text("second")
            dev.snapshot()
            self.assertEqual((dev.HOME / "app/web/index.html").read_text(), "second")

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
