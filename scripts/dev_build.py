"""在 Docker 中从当前工作区构建开发环境，不读取宿主机的依赖和私有配置。"""

from __future__ import annotations

import hashlib
import subprocess
from pathlib import Path


JUDGE_COMPOSE = "scripts/compose.judge.yaml"
MONOLITH_COMPOSE = "scripts/compose.monolith.yaml"
INPUTS = (
    "scripts/dev.Dockerfile", "scripts/dev-nginx.conf", "ports.env", "contracts/*.json",
    "apps/server/mvnw", "apps/server/.mvn/wrapper/maven-wrapper.properties",
    "apps/server/pom.xml", "apps/server/*/pom.xml", "apps/server/*/src/main/**/*",
    "apps/web/package*.json", "apps/web/tsconfig*.json", "apps/web/vite.config.ts",
    "apps/web/playwright.config.ts", "apps/web/index.html", "apps/web/.storybook/*.ts*",
    "apps/web/src/**/*", "apps/web/public/**/*", "apps/web/e2e/**/*.ts",
    "apps/judge-engine/Dockerfile", "apps/judge-engine/go.mod", "apps/judge-engine/go.sum",
    "apps/judge-engine/**/*.go",
)


def sources(root: Path, target: Path | None = None) -> str:
    # 只把应用构建所需的文件交给 Docker，包含未提交代码。两份 Compose 配置也参与更新判断。
    digest = hashlib.sha256()
    for pattern in (*INPUTS, JUDGE_COMPOSE, MONOLITH_COMPOSE):
        for path in sorted(root.glob(pattern)):
            if (not path.is_file() or path.name.startswith((".env", "application-local."))
                    or path.name.endswith(("_test.go", ".DS_Store"))):
                continue
            if path.resolve() != path:
                raise ValueError(f"构建输入不能使用符号链接，{path.relative_to(root)}")
            name = path.relative_to(root)
            content = path.read_bytes()
            digest.update(name.as_posix().encode() + b"\0" + hashlib.sha256(content).digest())
            if target and pattern in INPUTS:
                dest = target / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(content)
    return digest.hexdigest()


def compile_apps(context: Path, output: Path, arch: str, env: dict[str, str]) -> None:
    subprocess.run(["docker", "build", "-f", "scripts/dev.Dockerfile", "--build-arg", f"JUDGE_ARCH={arch}",
                    "--output", f"type=local,dest={output}", "."], cwd=context, env=env, check=True, timeout=1800)
