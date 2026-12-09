#!/usr/bin/env python3
"""按每门语言一份的包锁（locks/<语言>.lock.json）组装发布里的工具链。"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import build as builder
from artifacts import LANGUAGE, digest, read_lock

LOCKS = Path(__file__).resolve().parent / 'locks'


def locks(directory: Path = LOCKS) -> dict[str, Path]:
    """语言编号 → 包锁路径；文件名就是语言编号，且必须与锁里的 language 一致。"""
    result: dict[str, Path] = {}
    for path in sorted(directory.glob('*.lock.json')):
        language = path.name[:-len('.lock.json')]
        if not LANGUAGE.fullmatch(language) or read_lock(path, for_build=True)['language'] != language:
            raise ValueError(f'lock file name and language differ: {path}')
        result[language] = path
    if not result:
        raise ValueError(f'no package locks in {directory}')
    return result


def union(paths: Sequence[Path]) -> dict[str, Any]:
    """所有语言的包合成一份锁：同一个包文件在两份锁里的摘要必须相同，否则拒绝。"""
    documents = [read_lock(path) for path in paths]
    base = documents[0]
    for doc in documents[1:]:
        for key in ('version', 'architecture', 'layout'):
            if doc.get(key) != base.get(key):
                raise ValueError(f'locks disagree on {key}')
    packages: dict[str, dict[str, Any]] = {}
    archives: dict[str, dict[str, Any]] = {}
    for doc in documents:
        for pkg in doc['packages']:
            if packages.setdefault(pkg['file'], pkg)['sha256'] != pkg['sha256']:
                raise ValueError('locks disagree on ' + pkg['file'])
        for arch in doc['archives']:
            if archives.setdefault(arch['file'], arch) != arch:
                raise ValueError('locks disagree on ' + arch['file'])
    return {
        'version': base['version'],
        'architecture': base['architecture'],
        'layout': base.get('layout'),
        'source': 'union of ' + ', '.join(p.name for p in paths) + ' for download and caching only',
        'packages': [packages[name] for name in sorted(packages)],
        'archives': [archives[name] for name in sorted(archives)],
    }


def build_release(release: Path, packages: Path, work: Path, directory: Path = LOCKS) -> None:
    toolchains = release / 'toolchains'
    toolchains.mkdir(mode=0o755)
    work.mkdir(mode=0o755)
    for language, lock in locks(directory).items():
        target = toolchains / language
        target.mkdir(mode=0o755)
        output = work / language
        builder.build(lock, packages, output)
        shutil.copyfile(lock, target / 'packages.lock.json')
        shutil.copytree(output / 'rootfs', target / 'rootfs', symlinks=True)
        shutil.copyfile(output / 'manifest.json', target / 'manifest.json')
        print(f'{language}={digest(target / "manifest.json")}')


def prune(lock: Path, packages: Path) -> None:
    """删掉包目录里锁未列出的 .deb / .tar.gz（旧缓存留下的）。"""
    document = read_lock(lock)
    listed = {item['file'] for item in document['packages'] + document['archives']}
    for path in sorted(packages.iterdir()):
        if (
            path.name not in listed
            and (path.suffix == '.deb' or path.name.endswith('.tar.gz'))
            and path.is_file()
            and not path.is_symlink()
        ):
            path.unlink()
            print('removed unlisted ' + path.name)


def release_digests(release: Path) -> dict[str, str]:
    root = release / 'toolchains'
    return {path.name: digest(path / 'manifest.json') for path in sorted(root.iterdir())}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('union').add_argument('--output', type=Path, required=True)
    build_p = commands.add_parser('build')
    for arg in ('--release', '--packages', '--work'):
        build_p.add_argument(arg, type=Path, required=True)
    prune_p = commands.add_parser('prune')
    for arg in ('--lock', '--packages'):
        prune_p.add_argument(arg, type=Path, required=True)
    commands.add_parser('digests').add_argument('--release', type=Path, required=True)
    args = parser.parse_args(argv)
    if args.command == 'union':
        document = union(list(locks().values()))
        args.output.write_text(json.dumps(document, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    elif args.command == 'prune':
        prune(args.lock, args.packages)
    elif args.command == 'build':
        build_release(args.release, args.packages, args.work)
    else:
        for language, value in release_digests(args.release).items():
            print(f'{language}={value}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
