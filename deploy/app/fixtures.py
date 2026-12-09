#!/usr/bin/env python3
"""应用部署工具测试使用的最小发布、本机替身与临时目录基类。"""

from __future__ import annotations

import tempfile
import unittest
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from artifacts import DATABASES, JARS, OPS, SERVICES, Manifest, artifact_digest, digest
from host import Host, Mysql
from release import package
from state import Store, save

PORTS = dict(zip(SERVICES, (8081, 8082, 8083, 18084, 8080)))
MYSQL = Mysql('fixture-mysql', '/run/client.cnf', 'fixture_')
NODE = dict(release='fixture-node', mainPid=123, activeState='active')

def contents(root: Path, label: str = 'old', migration: str = 'schema') -> dict[str, Path]:
    root.mkdir()
    result: dict[str, Path] = {}
    for name in JARS:
        (path := root / name).parent.mkdir(exist_ok=True)
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('BOOT-INF/classes/db/migration/V1__fixture.sql', migration)
            archive.writestr('BOOT-INF/classes/fixture.txt', label)
        result[name] = path
    for name, text in (('web/index.html', label), (OPS, '#!/bin/sh\nexit 0\n')):
        (path := root / name).parent.mkdir(exist_ok=True)
        path.write_text(text)
        result[name] = path
    return result

def legacy(root: Path, label: str = 'old', migration: str = 'schema') -> Manifest:
    files = {name: digest(path) for name, path in contents(root, label, migration).items()}
    doc = dict(sourceSha=None, files=files, artifactSetSha256=artifact_digest(files))
    save(root / 'release.json', doc, 0o644)
    return Manifest.parse(doc, legacy=True)

def installation(root: Path) -> Store:
    (home := root / 'home').mkdir()
    (home / 'releases').mkdir()
    manifest = legacy(home / 'releases/old')
    (home / 'current').symlink_to('releases/old')
    save(home / 'deployment.json', dict(
        sourceSha=None, judgeRelease='obsolete-node', release='old', previous=None, artifactSetSha256=manifest.artifact_sha256,
        ports=PORTS, services=[f'cherry-app-{name}.service' for name in SERVICES], webListen='127.0.0.1:18080',
    ), 0o644)
    return Store(home, trusted=False)

def bundle(root: Path) -> tuple[Path, str, str]:
    (output := root / 'package').mkdir()
    meta = package('a' * 40, contents(root / 'inputs', 'new'), output)
    return output / 'app.tar.gz', str(meta['sha256']), str(meta['release'])

@dataclass
class Scenario:
    fail_backup: bool = False
    fail_start: int = 0
    migrate_on_start: bool = False
    fail_stop: int = 0
    fail_history_after_start: bool = False
    running: bool = True
    changed: bool = False
    stops: int = 0
    starts: int = 0
    events: list[str] = field(default_factory=list)

def fake_host(s: Scenario) -> type[Host]:
    class Fake(Host):
        def preflight(self) -> dict[str, Any]:
            s.events.append('preflight')
            return dict(NODE)
        def stop(self) -> None:
            s.events.append('stop')
            s.stops += 1
            if s.fail_stop:
                s.fail_stop -= 1
                raise RuntimeError('fixture stop failure')
            s.running = False
        def start(self) -> None:
            s.events.append('start')
            s.starts += 1
            s.running = True
            if s.migrate_on_start:
                s.changed = True
            if s.fail_start:
                s.fail_start -= 1
                raise RuntimeError('fixture startup failure')
        def backup(self) -> str:
            s.events.append('backup')
            if s.fail_backup:
                raise RuntimeError('fixture backup failure')
            (path := self.directory / 'databases.sql.gz').write_bytes(b'fixture backup')
            return digest(path)
        def history(self) -> dict[str, str]:
            s.events.append('history')
            if s.fail_history_after_start and s.starts:
                raise RuntimeError('fixture history unavailable')
            return {name: ('b' if s.changed else 'a') * 64 for name in DATABASES}
        def unchanged_node(self, before: dict[str, Any]) -> None:
            if before != NODE:
                raise ValueError('fixture node changed')
    return Fake

class TempDirTestCase(unittest.TestCase):
    def temp_root(self) -> Path:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        return Path(tmp.name)
    def setUp(self) -> None:
        self.root = self.temp_root()
    def setup_upgrade(self, **kw: Any) -> tuple[Store, Path, str, str, Scenario, type[Host]]:
        root = self.temp_root()
        pkg, expected, new = bundle(root)
        scenario = Scenario(**kw)
        return installation(root), pkg, expected, new, scenario, fake_host(scenario)
