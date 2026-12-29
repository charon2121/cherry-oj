#!/usr/bin/env python3
"""校验进入 Git 的 Markdown 文档入口和本地链接。"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
LINK_PATTERN = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
ACTIVE_ENTRYPOINTS = (
    ROOT / "AGENTS.md",
    ROOT / "CLAUDE.md",
    ROOT / "README.md",
    ROOT / "docs" / "README.md",
    ROOT / "docs" / "product-principles.md",
    ROOT / "docs" / "UX_SPEC.md",
    ROOT / "docs" / "DESIGN.md",
)


def local_target(path: Path, raw_target: str) -> Path | None:
    target = raw_target.strip().strip("<>")
    if not target or target.startswith(("#", "http://", "https://", "mailto:")):
        return None
    return (path.parent / unquote(target.split("#", 1)[0])).resolve()


def tracked_paths() -> set[Path]:
    output = subprocess.check_output(("git", "ls-files", "-z"), cwd=ROOT)
    return {(ROOT / raw.decode("utf-8")).resolve() for raw in output.split(b"\0") if raw}


def repository_target_is_tracked(target: Path, repository_paths: set[Path]) -> bool:
    return target in repository_paths or any(target in path.parents for path in repository_paths)


def main() -> int:
    repository_paths = tracked_paths()
    markdowns = set(ACTIVE_ENTRYPOINTS)
    for directory in ("docs", "audits"):
        markdowns.update((ROOT / directory).rglob("*.md"))
    errors = [f"缺少文档入口：{p.relative_to(ROOT)}" for p in ACTIVE_ENTRYPOINTS if not p.is_file()]

    for path in sorted(markdowns):
        if not path.is_file():
            continue
        for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for match in LINK_PATTERN.finditer(line):
                raw = match.group(1)
                target = local_target(path, raw)
                if target is None:
                    continue
                if not target.exists():
                    errors.append(f"{path.relative_to(ROOT)}:{line_no}: 本地链接不存在：{raw}")
                elif not repository_target_is_tracked(target, repository_paths):
                    errors.append(f"{path.relative_to(ROOT)}:{line_no}: 本地链接目标未进入 Git：{raw}")

    ignore_lines = {
        line.strip()
        for line in (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    }
    if "docs/" in ignore_lines:
        errors.append(".gitignore 不能忽略全局文档目录：docs/")

    for error in errors:
        print(f"error: {error}", file=sys.stderr)
    if errors:
        print(f"发现 {len(errors)} 个文档入口或链接错误", file=sys.stderr)
        return 1
    print(f"✓ {len(markdowns)} 份 Markdown 文档入口和本地链接有效")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
