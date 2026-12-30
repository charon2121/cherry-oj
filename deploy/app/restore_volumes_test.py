#!/usr/bin/env python3
"""校验恢复演练中两个私有卷的备份权限与恢复前置条件。"""

from __future__ import annotations

import io
import stat
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from typing import BinaryIO
from unittest.mock import MagicMock, patch

import restore_volumes as volumes


class RestoreVolumesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.stack = MagicMock(root=self.root, docker_env={},
                               config={"COMPOSE_PROJECT_NAME": "cherry-dev-123456789a", "DEV_USER": "1001:1001"})
        self.data = {"agent-keys": b"synthetic key archive", "private-files": b"synthetic avatar archive"}
        self.run = self.enterContext(patch("restore_volumes.subprocess.run"))

    def backup(self) -> volumes.PrivateVolumes:
        def archive(cmd: list[str], *, stdout: BinaryIO, **kwargs: object) -> None:
            name = cmd[-1]
            self.assertIn(f"type=volume,src=cherry-dev-123456789a_{name},dst=/private,volume-nocopy,readonly", cmd)
            self.assertIn("--network=none", cmd)
            self.assertIn("--cap-drop=ALL", cmd)
            self.assertNotIn(self.data[name].decode(), str(cmd))
            stdout.write(self.data[name])

        self.run.side_effect = archive
        result = volumes.backup_private_volumes(self.stack)
        self.run.reset_mock(side_effect=True)
        return result

    def test_missing_project_volume_cannot_be_silently_recreated(self) -> None:
        self.stack.require_storage.side_effect = RuntimeError("缺少数据卷")
        with self.assertRaisesRegex(RuntimeError, "缺少数据卷"):
            volumes.backup_private_volumes(self.stack)
        self.run.assert_not_called()

    def test_private_archives_are_separate_and_validated_before_mounting(self) -> None:
        point = self.backup()
        for name, payload in self.data.items():
            path = self.root / f"{name}.tar"
            self.assertEqual(path.read_bytes(), payload)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            path.write_bytes(payload + b"changed")
            with self.subTest(name=name), self.assertRaisesRegex(RuntimeError, "摘要"):
                volumes.restore_private_volumes(self.stack, self.root, point)
            path.write_bytes(payload)
        self.run.assert_not_called()

    def test_occupied_second_volume_blocks_both_writes(self) -> None:
        point = self.backup()
        self.run.side_effect = [None, subprocess.CalledProcessError(1, "docker")]
        with self.assertRaisesRegex(RuntimeError, "private-files 目标卷非空"):
            volumes.restore_private_volumes(self.stack, self.root, point)
        for call in self.run.call_args_list:
            self.assertIn(",readonly", " ".join(call.args[0]))
            self.assertEqual(call.kwargs["stdin"], subprocess.DEVNULL)

    def test_restore_checks_both_readbacks_without_printing_private_content(self) -> None:
        point = self.backup()
        output = io.StringIO()
        with patch("restore_volumes._snapshot", side_effect=[point.keys, "wrong", point.keys, point.files]), \
                redirect_stdout(output):
            with self.assertRaisesRegex(RuntimeError, "private-files 恢复后"):
                volumes.restore_private_volumes(self.stack, self.root, point)
            self.assertEqual(output.getvalue(), "")
            volumes.restore_private_volumes(self.stack, self.root, point)
        self.assertIn("核对通过", output.getvalue())
        for payload in self.data.values():
            self.assertNotIn(payload.decode(), output.getvalue())
