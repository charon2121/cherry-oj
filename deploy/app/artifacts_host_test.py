#!/usr/bin/env python3
"""验证应用归档解包、旧发布兼容、源码导出隔离及本机进程/备份/健康检查边界。"""

from __future__ import annotations

import gzip
import hashlib
import io
import subprocess
import sys
import tarfile
import unittest
from unittest.mock import patch

import artifacts
import host
from fixtures import MYSQL, PORTS, TempDirTestCase, bundle, legacy
from host import Host, Mysql
from release import package, snapshot


class ArtifactsAndHostTests(TempDirTestCase):
    def test_bundle_legacy_tree_and_manifest_validation(self) -> None:
        archive, expected, name = bundle(self.root)
        manifest = artifacts.unpack(archive, expected, self.root / 'release')
        self.assertEqual((manifest.release, manifest.source_sha, (self.root / 'release' / artifacts.OPS).stat().st_mode & 0o777), (name, 'a' * 40, 0o755))
        self.assertEqual(artifacts.migration_files(self.root / 'release')['user'], {'BOOT-INF/classes/db/migration/V1__fixture.sql': hashlib.sha256(b'schema').hexdigest()})
        legacy(self.root / 'legacy')
        orig_legacy = (self.root / 'legacy/release.json').read_bytes()
        with self.assertRaises(ValueError):
            artifacts.verify_tree(self.root / 'legacy')
        self.assertTrue(artifacts.verify_tree(self.root / 'legacy', legacy=True).legacy and (self.root / 'legacy/release.json').read_bytes() == orig_legacy)
        for kind in ('tamper', 'extra', 'missing', 'link', 'directory-link', 'extra-directory'):
            legacy((root := self.temp_root()) / 'release')
            path = root / 'release/web/index.html'
            if kind == 'tamper':
                path.write_text('changed')
            elif kind == 'extra':
                (path.parent / 'extra.js').write_text('extra')
            elif kind == 'missing':
                path.unlink()
            elif kind == 'link':
                path.unlink()
                path.symlink_to(root / 'outside')
            elif kind == 'directory-link':
                (path.parent / 'linked').symlink_to(root)
            else:
                (path.parent / 'empty').mkdir()
            with self.assertRaises(ValueError):
                artifacts.verify_tree(root / 'release', legacy=True)
        original = artifacts.read_json(self.root / 'release/release.json')
        for key, value in (('version', True), ('version', 2), ('sourceSha', None), ('release', '../bad'), ('artifactSetSha256', '0' * 64), ('unknown', 'field')):
            with self.assertRaises(ValueError):
                artifacts.Manifest.parse(dict(original, **{key: value}))
        for key in original:
            with self.assertRaises((ValueError, KeyError)):
                artifacts.Manifest.parse({k: v for k, v in original.items() if k != key})

    def test_archive_security_bounds_and_snapshot(self) -> None:
        for entries in ([('../outside', tarfile.REGTYPE)], [('/outside', tarfile.REGTYPE)], [('web/a', tarfile.REGTYPE), ('web/a', tarfile.REGTYPE)],
                        [('web/link', tarfile.SYMTYPE)], [('web/link', tarfile.LNKTYPE)], [('web/device', tarfile.CHRTYPE)],
                        [('web/pipe', tarfile.FIFOTYPE)], [('web/a', tarfile.REGTYPE), ('web/a/child', tarfile.REGTYPE)]):
            archive = (root := self.temp_root()) / 'input.tar.gz'
            with tarfile.open(archive, 'w:gz') as out:
                for name, kind in entries:
                    m = tarfile.TarInfo(name)
                    m.type, m.linkname, m.size = kind, '../../outside', 1 if kind == tarfile.REGTYPE else 0
                    out.addfile(m, io.BytesIO(b'x') if m.size else None)
            with self.assertRaises((ValueError, OSError)):
                artifacts.unpack(archive, artifacts.digest(archive), root / 'release')
            self.assertFalse((root / 'outside').exists())
        for kind in ('digest', 'package', 'expanded', 'count', 'reuse'):
            archive, expected, _ = bundle(root := self.temp_root())
            if kind == 'reuse':
                (root / 'release').mkdir()
                (root / 'release/keep').write_text('keep')
            with patch.object(artifacts, 'PACKAGE_LIMIT', 1 if kind == 'package' else 1 << 30), \
                    patch.object(artifacts, 'EXPANDED_LIMIT', 1 if kind == 'expanded' else 1 << 30), \
                    patch.object(artifacts, 'FILE_LIMIT', 1 if kind == 'count' else 16384), self.assertRaises((ValueError, OSError)):
                artifacts.unpack(archive, '0' * 64 if kind == 'digest' else expected, root / 'release')
            if kind == 'reuse':
                self.assertEqual((root / 'release/keep').read_text(), 'keep')
        (doc := self.root / 'dup.json').write_text('{"version":1,"version":2}')
        with self.assertRaises(ValueError):
            artifacts.read_json(doc)
        hdr = tarfile.TarInfo('pax')
        hdr.type, hdr.size = tarfile.XHDTYPE, artifacts.MANIFEST_LIMIT + 1
        with self.assertRaises(ValueError):
            artifacts.bounded_tar_info().frombuf(hdr.tobuf(), 'utf-8', 'strict')
        archive, expected, _ = bundle(self.root)
        manifest = artifacts.unpack(archive, expected, self.root / 'valid')
        long_name = 'web/' + 'long-' * 30 + '.js'
        (self.root / 'valid' / long_name).write_text('long asset')
        (out_dir := self.root / 'long-pkg').mkdir()
        meta = package('a' * 40, {k: self.root / 'valid' / k for k in (*manifest.files, long_name)}, out_dir)
        self.assertIn(long_name, artifacts.unpack(out_dir / 'app.tar.gz', str(meta['sha256']), self.root / 'long-res').files)
        (repo := self.root / 'repo').mkdir()
        subprocess.run(['git', 'init', '-q', str(repo)], check=True)
        (repo / 'source.txt').write_text('committed')
        (repo / '.gitignore').write_text('target/\n.env.local\n')
        subprocess.run(['git', 'add', '.'], cwd=repo, check=True)
        subprocess.run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=F', '-c', 'user.email=f@example.invalid', 'commit', '-qm', 'f'], cwd=repo, check=True)
        sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()
        (repo / 'source.txt').write_text('dirty')
        (repo / '.env.local').write_text('private')
        (repo / 'target').mkdir()
        (repo / 'target/old.jar').write_text('stale')
        (repo / 'untracked').write_text('untracked')
        self.assertEqual(snapshot(repo, 'HEAD', exported := self.root / 'source'), sha)
        self.assertTrue((exported / 'source.txt').read_text() == 'committed' and (repo / 'source.txt').read_text() == 'dirty' and all(not (exported / x).exists() for x in ('target', '.env.local', 'untracked')))

    def test_host_mysql_commands_and_backup_boundaries(self) -> None:
        for val in (('--privileged', '/run/client.cnf', 'fixture_'), ('mysql', '../../client.cnf', 'fixture_'),
                    ('mysql', '/run/../client.cnf', 'fixture_'), ('mysql', '/run/client.cnf', 'a;DROP DATABASE x;'), ('mysql', False, 'fixture_')):
            with self.assertRaises(ValueError):
                Mysql(*val)  # type: ignore[arg-type]
        tool = Host(MYSQL, PORTS, self.root)
        with self.assertRaises(subprocess.TimeoutExpired):
            tool.command([sys.executable, '-c', 'import time;time.sleep(30)'], timeout=0.05)
        self.assertEqual((tool.command([sys.executable, '-c', 'print("first")']), tool.command([sys.executable, '-c', 'print("second")'])), ('first', 'second'))
        self.assertEqual(((self.root / '002-command.log').read_text().strip(), (self.root / '003-command.log').read_text().strip()), ('first', 'second'))
        real_popen = subprocess.Popen
        for failure in (False, True):
            root, script = self.temp_root(), f'import sys;print("fixture dump");sys.exit({int(failure)})'
            with patch.object(host.subprocess, 'Popen', side_effect=lambda *a, **kw: real_popen([sys.executable, '-c', script], **kw)):
                if failure:
                    with self.assertRaises(RuntimeError):
                        Host(MYSQL, PORTS, root).backup()
                    self.assertTrue((root / 'databases.sql.gz.partial').exists() and not (root / 'databases.sql.gz').exists())
                else:
                    self.assertEqual(Host(MYSQL, PORTS, root).backup(), artifacts.digest(root / 'databases.sql.gz'))
                    with gzip.open(root / 'databases.sql.gz', 'rt') as stream:
                        self.assertTrue(stream.read() == 'fixture dump\n' and not (root / 'databases.sql.gz.partial').exists())
        children: list[subprocess.Popen] = []
        with patch.object(host.subprocess, 'Popen', side_effect=lambda *a, **kw: (children.append(c := real_popen([sys.executable, '-c', 'import time;time.sleep(30)'], **kw)), c)[1]), \
                patch.object(host.time, 'monotonic', side_effect=[0, 181]), self.assertRaises(TimeoutError):
            tool.backup()
        self.assertTrue(children[0].poll() is not None and not (self.root / 'databases.sql.gz').exists())

    def test_host_health_listeners_units_and_stop(self) -> None:
        tool = Host(MYSQL, PORTS, self.root)
        with patch.object(tool, 'unit', return_value={'ActiveState': 'failed'}), patch.object(tool, 'get') as get, self.assertRaisesRegex(RuntimeError, '已经退出'):
            tool.health('user')
        get.assert_not_called()
        lines = '\n'.join(f'LISTEN 0 128 127.0.0.1:{p} 0.0.0.0:*' for p in (*PORTS.values(), 18080))
        with patch.object(tool, 'command', return_value=lines.replace('127.0.0.1:8081', '[::ffff:127.0.0.1]:8081')):
            tool.listeners()
        for addr in ('[::]', '0.0.0.0', '[::ffff:0.0.0.0]', '192.0.2.1'):
            with patch.object(tool, 'command', return_value=f'{lines}\nLISTEN 0 128 {addr}:8080 [::]:*'), self.assertRaisesRegex(ValueError, '回环'):
                tool.listeners()
        def props(argv: list[str], timeout: float = 45) -> str:
            svc = argv[2].removeprefix('cherry-app-').removesuffix('.service')
            return f'User=cherry-app-{svc}\nGroup=cherry-app-{svc}\nWorkingDirectory=/var/lib/cherry-app/{svc}\nExecStart={{ path=/usr/bin/java ; argv[]=/usr/bin/java -jar /opt/cherry-app/current/jars/{svc}-service.jar ; }}'
        with patch.object(tool, 'command', side_effect=props):
            tool.app_units()
        for bad in ('User=root', 'Group=root', 'WorkingDirectory=/tmp', 'ExecStart=java -jar /old/service.jar'):
            with patch.object(tool, 'command', return_value=bad), self.assertRaises(ValueError):
                tool.app_units()
        with patch.object(tool, 'command'), patch.object(tool, 'unit', return_value={'ActiveState': 'failed', 'MainPID': '0'}):
            tool.stop()
        for state in ({'ActiveState': 'inactive', 'MainPID': '123'}, {'ActiveState': 'deactivating', 'MainPID': '0'}, {'ActiveState': 'active', 'MainPID': '0'}):
            with patch.object(tool, 'command'), patch.object(tool, 'unit', return_value=state), self.assertRaises(RuntimeError):
                tool.stop()


if __name__ == '__main__':
    unittest.main()
