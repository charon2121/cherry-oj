#!/usr/bin/env python3
"""验证联合恢复演练的写入边界与故障清理。"""

from __future__ import annotations

import gzip
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

import restore_drill as drill
from fixtures import MYSQL, bundle


class RestoreDrillTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.enterContext(patch("restore_drill.local_port", return_value=15174))

    def test_wrong_package_or_project_collision_never_touches_existing_volumes(self) -> None:
        package, sha, _ = bundle(self.root)
        with patch.object(drill.Development, "compose") as compose, \
                patch("restore_drill.subprocess.check_output", return_value=b"existing"):
            for name, expected, reason in (("source", "0" * 64, "摘要"), ("target", sha, "已有")):
                with self.subTest(name=name), self.assertRaisesRegex((RuntimeError, ValueError), reason), \
                        drill.isolated(self.root / name, "test-image", package, expected):
                    self.fail("不应启动演练")
            compose.assert_not_called()

    def test_dirty_database_refused_before_import_and_ephemeral_stack_cleaned(self) -> None:
        package, sha, _ = bundle(self.root)
        with patch.object(drill.Development, "compose") as compose, \
                patch("restore_drill.snapshot"), patch("restore_drill.builder_arch", return_value="amd64"), \
                patch("restore_drill.image_arch", return_value="amd64"), \
                patch.object(drill.Development, "prepare_storage"), \
                patch.object(drill.Development, "sql", return_value="1"), \
                patch("restore_drill.subprocess.check_output", return_value=b""):
            with self.assertRaisesRegex(RuntimeError, "非空"), \
                    drill.isolated(self.root / "target", "test-image", package, sha):
                self.fail("非空库不应进入导入阶段")
            compose.assert_called_once_with("down", "--volumes")

    def test_wrong_builder_architecture_never_initializes_storage(self) -> None:
        package, sha, _ = bundle(self.root)
        with patch("restore_drill.snapshot"), patch("restore_drill.image_arch", return_value="arm64"), \
                patch("restore_drill.subprocess.check_output", return_value=b""), \
                patch.object(drill.Development, "compose") as compose:
            with self.assertRaisesRegex(RuntimeError, "架构"), \
                    drill.isolated(self.root / "target", "test-image", package, sha):
                self.fail("不应启动演练")
            compose.assert_not_called()

    def test_pending_work_stops_backup_even_if_queue_changes_during_shutdown(self) -> None:
        for values in (["1"] * 30, ["0", "1"]):
            stack = MagicMock(root=self.root / "cherry-restore-example/source")
            stack.sql.side_effect = values
            with patch("restore_drill.time.sleep"), patch("restore_drill.database") as database, \
                    self.assertRaisesRegex(RuntimeError, "任务或事件"):
                drill.backup(stack, [], uuid4())
            database.assert_not_called()

    def test_non_drill_stack_cannot_be_interrupted(self) -> None:
        stack = MagicMock(root=self.root / "source")
        with self.assertRaisesRegex(RuntimeError, "临时演练源栈"):
            drill.backup(stack, [], uuid4())
        stack.compose.assert_not_called()

    def test_old_answers_must_survive_the_switch_before_the_backup(self) -> None:
        stack = MagicMock()
        original = [f"hash  .store/published/{version}/{name}"
                    for version in ("old", "core") for name in ("testdata.json", "1.in", "1.out")]
        stack.compose.return_value = "\n".join(original)
        before = drill.files(stack, versions=2)
        current = original + [line.replace("/old/", "/new/") for line in original[:3]]
        stack.compose.return_value = "\n".join(current)
        self.assertEqual(drill.files(stack, versions=3, retained=before), sorted(current))
        for replacement in ("", "changed  .store/published/old/1.out"):
            stack.compose.return_value = "\n".join(current).replace(original[2], replacement)
            with self.subTest(replacement=replacement), self.assertRaisesRegex(RuntimeError, "原测试文件"):
                drill.files(stack, versions=3, retained=before)
        stack.compose.return_value = "\n".join(current[:-1])
        with self.assertRaisesRegex(RuntimeError, "配对"):
            drill.files(stack, versions=3, retained=before)

    def test_tampered_backup_rejected_before_database_or_file_import(self) -> None:
        sql, assets = self.root / "databases.sql.gz", self.root / "assets.tar.gz"
        sql.write_bytes(b"sql")
        assets.write_bytes(b"files")
        point = drill.Backup({}, "rows", drill.digest(sql), drill.digest(assets), [], drill.PrivateVolumes("k", "f"))
        with patch("restore_drill.database") as database, patch("restore_drill.subprocess.run") as run:
            for path in (sql, assets):
                original = path.read_bytes()
                path.write_bytes(original + b"x")
                with self.subTest(file=path.name), self.assertRaisesRegex(RuntimeError, "摘要"):
                    drill.restore(MagicMock(), self.root, point)
                path.write_bytes(original)
            database.assert_not_called()
            run.assert_not_called()

    def test_import_preserves_binary_and_checks_history_rows_and_files(self) -> None:
        sql, assets = self.root / "databases.sql.gz", self.root / "assets.tar.gz"
        payload = b"fixture\x00\xff"
        sql.write_bytes(gzip.compress(payload))
        assets.write_bytes(b"files")
        point = drill.Backup({"server": "ok"}, "rows", drill.digest(sql), drill.digest(assets),
                             ["original"], drill.PrivateVolumes("k", "f"))
        with patch("restore_drill.database") as database, patch("restore_drill.subprocess.run") as run, \
                patch("restore_drill.restore_private_volumes") as volumes, \
                patch("restore_drill.logical_data", return_value=point.rows), \
                patch("restore_drill.files", return_value=point.files):
            database.return_value.mysql = MYSQL
            database.return_value.history.return_value = point.history
            stack = drill.Development(drill.settings(15174, "test-image"))
            for changed, reason in ((replace(point, history={}), "Flyway"), (replace(point, rows="wrong"), "业务数据"),
                                    (replace(point, files=[]), "文件")):
                with self.subTest(reason=reason), self.assertRaisesRegex(RuntimeError, reason):
                    drill.restore(stack, self.root, changed)
                volumes.assert_called_with(stack, self.root, point.private)
            first = run.call_args_list[0]
            self.assertEqual(first.kwargs["input"], payload)
            self.assertIn("--binary-mode", first.args[0])
            self.assertIn("-i", first.args[0])

    def test_new_submission_cannot_hide_historical_digest_mismatch(self) -> None:
        stack = MagicMock()
        for row in (("old", "new"), ("new", "old"), ("", ""), ("new", "new")):
            stack.sql.side_effect = row
            with self.subTest(row=row), self.assertRaisesRegex(RuntimeError, "指纹"):
                drill.evidence(stack, uuid4(), "old")
