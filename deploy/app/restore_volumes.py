#!/usr/bin/env python3
"""在一次性演练栈之间独立保存和恢复助手主密钥与私有文件。"""

from __future__ import annotations

import os
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO

from artifacts import digest, stream_digest

if TYPE_CHECKING:
    from dev import Development


@dataclass(frozen=True)
class PrivateVolumes:
    keys: str
    files: str


# 两个卷都只存放当前服务账号的普通文件。拒绝隐藏项、链接和额外目录。
# 用相同镜像按文件名排序打包，恢复后能逐字节核对内容、路径、属主和权限。
SNAPSHOT = r"""
bad=$(find . -mindepth 1 -maxdepth 1 ! \( -type f -links 1 -perm 600 ! -name '.*' \))
test -z "$bad"
set -- ./*
for file do
    test -s "$file"
    test "$(stat -c %u:%g "$file")" = "$owner"
done
if [ "$name" = agent-keys ]; then
    test "$#" = 1
    test "$1" = ./agent.key
    test "$(stat -c %s ./agent.key)" = 32
fi
exec tar cf - "$@"
"""
EMPTY = 'entries=$(ls -A); test -z "$entries"'


def _command(stack: Development, name: str, script: str, *, write: bool = False) -> list[str]:
    project = stack.config["COMPOSE_PROJECT_NAME"]
    mount = f"type=volume,src={project}_{name},dst=/private,volume-nocopy"
    owner = stack.config["DEV_USER"]
    return ["docker", "run", "--rm", "-i", "--network=none", "--read-only", "--cap-drop=ALL",
            "--user", owner, "--mount", mount if write else mount + ",readonly", "-w", "/private",
            "--entrypoint", "sh", "redis:7-alpine", "-ec",
            'owner=$1; name=$2; test "$(stat -c %u:%g:%a .)" = "$owner:700"; ' + script,
            "private-volume", owner, name]


def _snapshot(stack: Development, name: str, target: BinaryIO) -> str:
    try:
        subprocess.run(_command(stack, name, SNAPSHOT), env=stack.docker_env, check=True, timeout=60,
                       stdin=subprocess.DEVNULL, stdout=target)
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f"{name} 读取失败，请检查文件类型、内容与权限") from error
    target.seek(0)
    return stream_digest(target)


def backup_private_volumes(stack: Development) -> PrivateVolumes:
    # Docker 会自动创建缺失的命名卷，因此须先核对 prepare_storage 创建的项目卷。
    stack.require_storage()

    def save(name: str) -> str:
        path = stack.root / f"{name}.tar"
        with open(path, "x+b", opener=lambda p, flags: os.open(p, flags, 0o600)) as target:
            return _snapshot(stack, name, target)

    return PrivateVolumes(save("agent-keys"), save("private-files"))


def restore_private_volumes(stack: Development, directory: Path, point: PrivateVolumes) -> None:
    archives = (("agent-keys", point.keys), ("private-files", point.files))
    for name, expected in archives:
        path = directory / f"{name}.tar"
        if path.is_symlink() or not path.is_file() or digest(path) != expected:
            raise RuntimeError(f"{name} 备份缺失或摘要不符")

    stack.require_storage()
    for name, _ in archives:
        try:
            subprocess.run(_command(stack, name, EMPTY), env=stack.docker_env, check=True,
                           timeout=30, stdin=subprocess.DEVNULL)
        except subprocess.CalledProcessError as error:
            raise RuntimeError(f"{name} 目标卷非空或不可用，拒绝导入") from error

    for name, expected in archives:
        with (directory / f"{name}.tar").open("rb") as source:
            subprocess.run(_command(stack, name, EMPTY + "; exec tar xokf -", write=True),
                           env=stack.docker_env, check=True, timeout=60, stdin=source)
        with tempfile.TemporaryFile() as target:
            if _snapshot(stack, name, target) != expected:
                raise RuntimeError(f"{name} 恢复后的文件或权限不一致")
    print("助手主密钥和私有文件卷的文件内容、属主与权限核对通过", flush=True)
