#!/usr/bin/env python3
"""在本机架构上生成一套匹配的 Web、单体和判题镜像，发布由工作流负责。"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from dev_build import compile_apps, sources


def build(context: Path, role: str, prefix: str, arch: str) -> str:
    image = f"{prefix}-{role}-{arch}"
    subprocess.run(["docker", "build", "--target", role, "--tag", image,
                    "--label", "org.opencontainers.image.source=https://github.com/charon2121/cherry-oj",
                    "."], cwd=context, check=True, timeout=1800)
    return image


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prefix", help="镜像仓库和版本前缀，例如 cherry-oj:test")
    parser.add_argument("arch", choices=("amd64", "arm64"))
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        source = Path(directory) / "src"
        output = Path(directory) / "dist"
        sources(ROOT, source)
        judge = build(source / "apps/judge-engine", "judge", args.prefix, args.arch)
        manifest = subprocess.check_output([
            "docker", "image", "inspect", "--format",
            '{"id":"{{.Id}}","arch":"{{.Architecture}}","os":"{{.Os}}"}', judge,
        ], timeout=20)
        platform = json.loads(manifest)
        if platform["arch"] != args.arch or platform["os"] != "linux":
            raise RuntimeError(f"需要 Linux {args.arch} 构建环境，实际为 {platform}")
        compile_apps(source, output, args.arch, os.environ.copy())
        (output / "manifest.json").write_bytes(manifest)
        for name in ("Dockerfile", "prepare.sh", "start.sh"):
            shutil.copyfile(HERE / name, output / name)
        for role in ("server", "web"):
            build(output, role, args.prefix, args.arch)
    print(f"✓ 已生成 {args.arch} 的三份镜像")
    return 0


if __name__ == "__main__":
    sys.exit(main())
