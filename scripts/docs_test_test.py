#!/usr/bin/env python3
"""测试文档链接校验器对 Git 跟踪状态的判断。"""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import docs_test  # noqa: E402
from docs_test import repository_target_is_tracked  # noqa: E402


class RepositoryTargetTest(unittest.TestCase):
    def test_repository_target_tracking(self) -> None:
        root = Path("/repository")
        cases = (
            ("tracked file", root / "docs/product.md", {root / "docs/product.md"}, True),
            ("tracked dir", root / "docs", {root / "docs/README.md", root / "docs/product.md"}, True),
            ("untracked", root / "tutorial/README.md", {root / "docs/README.md"}, False),
        )
        for name, target, tracked, expected in cases:
            with self.subTest(name):
                self.assertIs(repository_target_is_tracked(target, tracked), expected)

    def test_entrypoint_links_are_checked_like_other_document_links(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch).resolve()
            entrypoints = tuple(root / p.relative_to(docs_test.ROOT) for p in docs_test.ACTIVE_ENTRYPOINTS)
            for path in entrypoints:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("# 入口\n", encoding="utf-8")
            (root / ".gitignore").write_text("", encoding="utf-8")
            (root / "AGENTS.md").write_text("# 入口\n\n[协议](./docs/protocols/missing.md)\n", encoding="utf-8")
            tracked = set(entrypoints)
            with (
                patch.object(docs_test, "ROOT", root),
                patch.object(docs_test, "ACTIVE_ENTRYPOINTS", entrypoints),
                patch.object(docs_test, "tracked_paths", return_value=tracked),
                patch("sys.stdout", new_callable=io.StringIO),
                patch("sys.stderr", new_callable=io.StringIO),
            ):
                self.assertEqual(docs_test.main(), 1)
                target = root / "docs/protocols/missing.md"
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("# 协议\n", encoding="utf-8")
                tracked.add(target)
                self.assertEqual(docs_test.main(), 0)

    def test_audit_images_must_exist_and_be_tracked(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch).resolve()
            (root / ".gitignore").touch()
            report = root / "audits/review.md"
            report.parent.mkdir()
            report.write_text("![](evidence/before.png)", encoding="utf-8")
            image = root / "audits/evidence/before.png"
            tracked = {report}
            with (
                patch.object(docs_test, "ROOT", root),
                patch.object(docs_test, "ACTIVE_ENTRYPOINTS", ()),
                patch.object(docs_test, "tracked_paths", return_value=tracked),
                patch("sys.stdout", new_callable=io.StringIO),
                patch("sys.stderr", new_callable=io.StringIO),
            ):
                self.assertEqual(docs_test.main(), 1)
                image.parent.mkdir()
                image.touch()
                self.assertEqual(docs_test.main(), 1)
                tracked.add(image)
                self.assertEqual(docs_test.main(), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
