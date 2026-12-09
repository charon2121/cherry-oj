#!/usr/bin/env python3
"""从固定的 Ubuntu 快照索引解析根包的依赖闭包，写出可审阅的包锁。"""

from __future__ import annotations

import argparse
import json
import lzma
import re
import sys
import time
import urllib.request
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from artifacts import LANGUAGE
from download import SNAPSHOT, SUITES, fetch_stanzas, package_stanzas

ARCHITECTURES = ('amd64', 'all')
MAX_INDEX_BYTES = 64 << 20
RELATION = re.compile(
    r'^([a-z0-9][a-z0-9+.-]*)(?::[a-z0-9-]+)?\s*(?:\(\s*(<<|<=|=|>=|>>)\s*([^)\s]+)\s*\))?\s*(?:\[[^]]*\])?\s*(?:<[^>]*>)*$'
)


def _order(char: str) -> int:
    # dpkg：~ 排在一切之前（包括空），字母在非字母符号之前。
    if char == '~':
        return -1
    if char.isdigit():
        return 0
    return ord(char) if char.isalpha() else ord(char) + 256


def _compare_part(a: str, b: str) -> int:
    while a or b:
        pa, pb = re.match(r'[^0-9]*', a).group(), re.match(r'[^0-9]*', b).group()
        for i in range(max(len(pa), len(pb))):
            ca = _order(pa[i]) if i < len(pa) else 0
            cb = _order(pb[i]) if i < len(pb) else 0
            if ca != cb:
                return -1 if ca < cb else 1
        a, b = a[len(pa):], b[len(pb):]
        da, db = re.match(r'[0-9]*', a).group(), re.match(r'[0-9]*', b).group()
        na, nb = int(da or 0), int(db or 0)
        if na != nb:
            return -1 if na < nb else 1
        a, b = a[len(da):], b[len(db):]
    return 0


def compare_versions(a: str, b: str) -> int:
    """按 dpkg 规则比较两个版本，返回 -1、0 或 1。"""
    def split(version: str) -> tuple[int, str, str]:
        epoch, _, rest = version.rpartition(':') if ':' in version else ('0', '', version)
        upstream, _, revision = rest.rpartition('-') if '-' in rest else (rest, '', '0')
        return int(epoch or 0), upstream, revision

    ea, ua, ra = split(a)
    eb, ub, rb = split(b)
    if ea != eb:
        return -1 if ea < eb else 1
    return _compare_part(ua, ub) or _compare_part(ra, rb)


def satisfies(version: str, op: str | None, wanted: str | None) -> bool:
    if op is None or wanted is None:
        return True
    c = compare_versions(version, wanted)
    return {'<<': c < 0, '<=': c <= 0, '=': c == 0, '>=': c >= 0, '>>': c > 0}[op]


def fetch_index(base: str, suite: str, component: str, open_url: Any = urllib.request.urlopen,
                attempts: int = 3, sleep: Callable[[float], None] = time.sleep) -> list[dict[str, str]]:
    return fetch_stanzas(base, suite, component, open_url=open_url, max_bytes=MAX_INDEX_BYTES,
                         attempts=attempts, sleep=sleep)


def read_index(path: Path) -> list[dict[str, str]]:
    if path.stat().st_size > MAX_INDEX_BYTES:
        raise ValueError(f'package index too large: {path}')
    with lzma.open(path, 'rt', encoding='utf-8') as stream:
        return list(package_stanzas(stream))


def parse_relations(field: str) -> list[list[tuple[str, str | None, str | None]]]:
    """「a (>= 1), b | c」→ [[('a','>=','1')], [('b',None,None), ('c',None,None)]]。"""
    groups: list[list[tuple[str, str | None, str | None]]] = []
    for raw_group in field.split(','):
        group = raw_group.strip()
        if not group:
            continue
        alternatives = []
        for alt in group.split('|'):
            match = RELATION.match(alt.strip())
            if not match:
                raise ValueError(f'cannot parse relation: {alt.strip()!r}')
            alternatives.append(match.groups())
        groups.append(alternatives)
    return groups


class Index:
    """每个包名取最高版本；Provides 建成「虚包 → 提供者」。"""

    def __init__(self, stanzas: Sequence[dict[str, str]]) -> None:
        self.packages: dict[str, dict[str, str]] = {}
        for stanza in stanzas:
            name, arch = stanza.get('Package'), stanza.get('Architecture')
            if not name or arch not in ARCHITECTURES or 'SHA256' not in stanza or 'Filename' not in stanza:
                continue
            current = self.packages.get(name)
            if current is None or compare_versions(stanza['Version'], current['Version']) > 0:
                self.packages[name] = stanza
        self.providers: dict[str, list[str]] = {}
        for name, stanza in self.packages.items():
            for group in parse_relations(stanza.get('Provides', '')):
                for virtual, _, _ in group:
                    self.providers.setdefault(virtual, []).append(name)
        for names in self.providers.values():
            names.sort()


def resolve(index: Index, roots: Sequence[str]) -> tuple[dict[str, dict[str, str]], list[str]]:
    """返回（选中的包名 → 索引条目，审阅说明列表）。"""
    chosen: dict[str, dict[str, str]] = {}
    notes: list[str] = []
    queue: list[str] = []

    def provided(name: str, op: str | None, version: str | None) -> bool:
        stanza = chosen.get(name)
        if stanza is not None and satisfies(stanza['Version'], op, version):
            return True
        return op is None and any(provider in chosen for provider in index.providers.get(name, ()))

    def candidate(name: str, op: str | None, version: str | None) -> str | None:
        stanza = index.packages.get(name)
        if stanza is not None:
            return name if satisfies(stanza['Version'], op, version) else None
        return index.providers[name][0] if op is None and index.providers.get(name) else None

    for root in roots:
        if root not in index.packages:
            raise ValueError(f'root package not found: {root}')
        if root not in chosen:
            chosen[root] = index.packages[root]
            queue.append(root)
    while queue:
        name = queue.pop(0)
        stanza = chosen[name]
        for field in ('Pre-Depends', 'Depends'):
            for group in parse_relations(stanza.get(field, '')):
                if any(provided(*alt) for alt in group):
                    continue
                picked = next((c for alt in group if (c := candidate(*alt))), None)
                text = ' | '.join(a[0] + (f' ({a[1]} {a[2]})' if a[1] else '') for a in group)
                if picked is None:
                    raise ValueError(f'{name}: unsatisfiable {field}: {text}')
                if len(group) > 1 or picked != group[0][0]:
                    notes.append(f'{name}: {field} "{text}" → {picked}')
                if picked not in chosen:
                    chosen[picked] = index.packages[picked]
                    queue.append(picked)
    return chosen, notes


def local_filename(stanza: dict[str, str]) -> str:
    version = stanza['Version'].replace(':', '%3a')
    return f"{stanza['Package']}_{version}_{stanza['Architecture']}.deb"


def lock_document(language: str, roots: Sequence[str], chosen: dict[str, dict[str, str]],
                  base: str, components: Sequence[str]) -> dict[str, Any]:
    packages = [
        {'file': local_filename(s), 'package': s['Package'], 'version': s['Version'],
         'architecture': s['Architecture'], 'sha256': s['SHA256']}
        for s in sorted(chosen.values(), key=lambda s: s['Package'])
    ]
    return {
        'version': 2,
        'architecture': 'amd64',
        'layout': 'usr-merged',
        'source': f"Ubuntu {'/'.join(SUITES)} ({'/'.join(components)}) via {base}; resolved by rootfs/lock.py",
        'language': language,
        'roots': list(roots),
        'packages': packages,
        'archives': [],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--language', required=True, help='语言编号，与 judge 的语言注册表一致')
    parser.add_argument('--root', action='append', required=True, help='根包，可重复')
    parser.add_argument('--component', action='append', help='索引组件，默认 main；需要 universe 时显式给出')
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--address-failover', action='store_true', help='保留兼容参数：瞬态网络错误自动重试')
    parser.add_argument('--index-dir', type=Path, help='改读预先下载的索引 <套件>-<组件>-Packages.xz')
    args = parser.parse_args(argv)
    if not LANGUAGE.fullmatch(args.language):
        parser.error('invalid language id')
    components = tuple(args.component or ['main'])
    open_url = urllib.request.urlopen
    stanzas = [
        stanza
        for suite in SUITES
        for component in components
        for stanza in (
            read_index(args.index_dir / f'{suite}-{component}-Packages.xz')
            if args.index_dir
            else fetch_index(SNAPSHOT, suite, component, open_url)
        )
    ]
    chosen, notes = resolve(Index(stanzas), args.root)
    for note in notes:
        print('选择：' + note)
    document = lock_document(args.language, args.root, chosen, SNAPSHOT, components)
    args.output.write_text(json.dumps(document, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'✓ {args.language}：{len(chosen)} 个包，写入 {args.output}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
