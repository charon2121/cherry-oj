#!/usr/bin/env python3
"""核验应用发布清单、文件树与有界归档，不执行发布内容。"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import stat
import tarfile
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any, BinaryIO

VERSION = 2
SERVER = 'cherry-server.jar'
BUILDER = 'problem-build'
UNIT = 'cherry-server.service'
PORTS = {'server': 18084}
WEB_LISTEN = '127.0.0.1:18080'
RELEASE = re.compile(r'[a-z0-9][a-z0-9-]{0,63}')
SHA256 = re.compile(r'[0-9a-f]{64}')
SOURCE_SHA = re.compile(r'[0-9a-f]{40}')
PACKAGE_LIMIT = 512 << 20
EXPANDED_LIMIT = 1 << 30
MANIFEST_LIMIT = 2 << 20
FILE_LIMIT = 16384


def require_match(value: Any, pattern: re.Pattern[str], message: str, *, allow_none: bool = False) -> None:
    if value is None and allow_none:
        return
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ValueError(message)


class TarReader:
    def __init__(self, stream: BinaryIO) -> None:
        self.stream = stream
        self.total = 0

    def read(self, size: int) -> bytes:
        value = self.stream.read(size)
        self.total += len(value)
        # tar 头、路径元数据和填充也计量，不能用无文件载荷的压缩流绕过解包总量保护。
        if self.total > EXPANDED_LIMIT + FILE_LIMIT * 5120:
            raise ValueError('tar 数据与元数据总量超限')
        return value


def bounded_tar_info() -> type[tarfile.TarInfo]:
    headers = 0
    metadata = 0

    class BoundedInfo(tarfile.TarInfo):
        @classmethod
        def frombuf(cls, buf: bytes, encoding: str, errors: str) -> tarfile.TarInfo:
            nonlocal headers, metadata
            member = super().frombuf(buf, encoding, errors)
            headers += 1
            if headers > FILE_LIMIT * 2 or member.size < 0:
                raise ValueError('tar 头数量或大小无效')
            if member.type in (tarfile.XHDTYPE, tarfile.XGLTYPE, tarfile.GNUTYPE_LONGNAME, tarfile.GNUTYPE_LONGLINK):
                metadata += member.size
                if member.size > MANIFEST_LIMIT or metadata > FILE_LIMIT * 4096:
                    raise ValueError('tar 路径元数据超限')
            elif not member.isfile() or member.type == tarfile.GNUTYPE_SPARSE:
                raise ValueError('tar 不允许链接、目录或特殊条目')
            return member

    return BoundedInfo


def stream_digest(stream: BinaryIO) -> str:
    return hashlib.file_digest(stream, 'sha256').hexdigest()


def digest(path: Path) -> str:
    with path.open('rb') as stream:
        return stream_digest(stream)


def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('JSON 含重复字段: ' + key)
        result[key] = value
    return result


def read_json(path: Path, limit: int = MANIFEST_LIMIT) -> dict[str, Any]:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise ValueError('JSON 文件类型或大小无效: ' + str(path))
    value = json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=unique_object)
    if not isinstance(value, dict):
        raise ValueError('JSON 必须是对象: ' + str(path))
    return value


def relative_path(name: str) -> PurePosixPath:
    if (not isinstance(name, str) or len(name) > 4096 or '\\' in name
            or any(not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]*', part) for part in name.split('/'))):
        raise ValueError('发布文件路径无效')
    return PurePosixPath(name)


def allowed_file(name: str) -> bool:
    relative_path(name)
    return name in (SERVER, BUILDER) or name.startswith('web/')


def artifact_digest(files: dict[str, str]) -> str:
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class Manifest:
    release: str
    source_sha: str
    files: dict[str, str]
    artifact_sha256: str

    @classmethod
    def parse(cls, value: dict[str, Any]) -> Manifest:
        if (set(value) != {'version', 'release', 'sourceSha', 'files', 'artifactSetSha256'}
                or type(value['version']) is not int or value['version'] != VERSION):
            raise ValueError('只接受版本 2 的应用清单')
        require_match(value['sourceSha'], SOURCE_SHA, '应用清单提交身份无效')
        files = value['files']
        if not isinstance(files, dict) or not 0 < len(files) < FILE_LIMIT:
            raise ValueError('发布文件清单为空或超限')
        for name, expected in files.items():
            if not allowed_file(name):
                raise ValueError('发布文件名或摘要无效: ' + name)
            require_match(expected, SHA256, '发布文件名或摘要无效: ' + name)
        if not {SERVER, BUILDER, 'web/index.html'} <= set(files):
            raise ValueError('发布缺少固定 JAR、Web 入口或出题构建器')
        actual = artifact_digest(files)
        if value['artifactSetSha256'] != actual:
            raise ValueError('发布摘要集合不符')
        release = value['release']
        if release != f'app-{value["sourceSha"][:12]}-{actual[:12]}':
            raise ValueError('发布名与来源、摘要不符')
        return cls(release, value['sourceSha'], dict(files), actual)


def builder_arch(root: Path) -> str:
    with (root / BUILDER).open('rb') as source:
        header = source.read(64)
    arch = {62: 'amd64', 183: 'arm64'}.get(int.from_bytes(header[18:20], 'little'))
    if len(header) != 64 or header[:7] != b'\x7fELF\x02\x01\x01' or not arch:
        raise ValueError('problem-build 需要 Linux amd64 或 arm64 可执行文件')
    return arch


def verify_tree(root: Path, *, trusted: bool = False) -> Manifest:
    manifest = Manifest.parse(read_json(root / 'release.json'))
    expected = set(manifest.files) | {'release.json'}
    directories = {'.'} | {parent.as_posix() for name in expected for parent in PurePosixPath(name).parents}
    found: set[str] = set()
    total = 0
    for directory, subdirs, filenames in os.walk(root, followlinks=False):
        parent = Path(directory)
        for path in (parent, *(parent / n for n in subdirs), *(parent / n for n in filenames)):
            info = path.lstat()
            if not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):
                raise ValueError('发布不允许链接或特殊文件: ' + str(path))
            rel = path.relative_to(root).as_posix()
            if path.is_dir() and rel not in directories:
                raise ValueError('发布存在清单外目录: ' + str(path))
            if trusted and (info.st_uid != 0 or stat.S_IMODE(info.st_mode) & 0o7022):
                raise ValueError('发布属主或权限不安全: ' + str(path))
            if trusted:
                expected_mode = 0o755 if path.is_dir() or rel == BUILDER else 0o644
                if stat.S_IMODE(info.st_mode) != expected_mode:
                    raise ValueError('发布权限与清单规则不符: ' + str(path))
        for name in filenames:
            path = parent / name
            rel = path.relative_to(root).as_posix()
            found.add(rel)
            total += path.stat().st_size
            if len(found) > FILE_LIMIT or total > EXPANDED_LIMIT:
                raise ValueError('发布文件数或总大小超限')
            if rel not in expected:
                raise ValueError('发布存在清单外文件: ' + rel)
            if rel != 'release.json' and digest(path) != manifest.files[rel]:
                raise ValueError('发布文件摘要不符: ' + rel)
    if found != expected:
        raise ValueError('发布文件缺失')
    builder_arch(root)
    migration_files(root)
    return manifest


def unpack(package: Path, expected: str, output: Path) -> Manifest:
    require_match(expected, SHA256, '归档期望摘要无效')
    descriptor = os.open(package, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, 'rb') as source:
        before = os.fstat(source.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_size > PACKAGE_LIMIT or stream_digest(source) != expected:
            raise ValueError('应用归档类型、大小或摘要不符')
        source.seek(0)
        output.mkdir(mode=0o700)
        seen: set[str] = set()
        total = 0
        with gzip.GzipFile(fileobj=source) as compressed, \
                tarfile.open(fileobj=TarReader(compressed), mode='r|', tarinfo=bounded_tar_info()) as archive:
            for member in archive:
                name = member.name
                path = relative_path(name)
                if (not member.isfile() or name in seen or len(seen) >= FILE_LIMIT
                        or (name != 'release.json' and not allowed_file(name))):
                    raise ValueError('归档条目类型、名称或数量无效')
                seen.add(name)
                total += member.size
                if member.size < 0 or total > EXPANDED_LIMIT or (name == 'release.json' and member.size > MANIFEST_LIMIT):
                    raise ValueError('归档解包大小超限')
                destination = output / path
                destination.parent.mkdir(parents=True, exist_ok=True)
                content = archive.extractfile(member)
                if content is None:
                    raise ValueError('归档条目缺少内容')
                with content, destination.open('xb') as target:
                    copied = 0
                    while chunk := content.read(65536):
                        copied += len(chunk)
                        if copied > member.size:
                            raise ValueError('归档实际解包大小超限')
                        target.write(chunk)
                    if copied != member.size:
                        raise ValueError('归档内容被截断')
                destination.chmod(0o755 if name == BUILDER else 0o644)
        source.seek(0)
        after = os.fstat(source.fileno())
        key = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
        if key(before) != key(after) or stream_digest(source) != expected:
            raise ValueError('归档在核验期间改变')
    for directory, _, _ in os.walk(output):
        Path(directory).chmod(0o755)
    return verify_tree(output)


def task_queues(server: Path) -> set[str]:
    """按当前 JAR 内的消息契约检查队列，升级前和回滚后可能运行不同版本。"""
    try:
        with zipfile.ZipFile(server) as archive:
            modules = [info for info in archive.infolist()
                       if re.fullmatch(r'BOOT-INF/lib/task-support-[^/]+\.jar', info.filename)]
            if len(modules) != 1 or modules[0].file_size > 8 * 1024 * 1024:
                raise ValueError('单体 JAR 的任务模块缺失、重复或过大')
            library = io.BytesIO(archive.read(modules[0]))
        with zipfile.ZipFile(library) as module:
            schemas = [info for info in module.infolist() if info.filename == 'contracts/task-message.schema.json']
            if len(schemas) != 1 or schemas[0].file_size > MANIFEST_LIMIT:
                raise ValueError('任务模块的消息契约缺失、重复或过大')
            schema = json.loads(module.read(schemas[0]))
        routes = schema['x-transport']['routingKeys']
        kinds = schema['properties']['kind']['enum']
        if (schema['x-contract-version'] != 1 or not isinstance(routes, dict) or not routes
                or not isinstance(kinds, list) or set(routes) != set(kinds)
                or not all(isinstance(q, str) and re.fullmatch(r'[a-z][a-z0-9_.-]{0,254}', q) for q in routes.values())
                or len(set(routes.values())) != len(routes)):
            raise ValueError('消息契约的队列路由无效')
        return set(routes.values())
    except (zipfile.BadZipFile, json.JSONDecodeError, KeyError, TypeError) as exc:
        raise ValueError('无法读取单体 JAR 中的任务路由') from exc


def migration_files(root: Path) -> dict[str, str]:
    files: dict[str, str] = {}
    try:
        with zipfile.ZipFile(root / SERVER) as archive:
            for info in archive.infolist():
                if not info.filename.startswith('BOOT-INF/classes/db/migration/') or not info.filename.endswith('.sql'):
                    continue
                if info.filename in files or info.file_size > MANIFEST_LIMIT:
                    raise ValueError('JAR 的数据库迁移重复或超限')
                with archive.open(info) as content:
                    files[info.filename] = stream_digest(content)
    except zipfile.BadZipFile as exc:
        raise ValueError('单体 JAR 无效') from exc
    if not files:
        raise ValueError('单体 JAR 缺少数据库迁移')
    return files
