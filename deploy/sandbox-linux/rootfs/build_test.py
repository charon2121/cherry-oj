"""运行时归档校验解包、rootfs 封装与多语言工具链锁测试。"""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import artifacts
import build as rootfs_build
import toolchains

def record(content: bytes = b'archive') -> dict:
    return dict(file='runtime.tar.gz', url='https://runtime.example/v1/runtime.tar.gz', sha256=hashlib.sha256(content).hexdigest(),
                sizeBytes=len(content), stripPrefix='runtime', target='usr/lib/runtime', bin={'runtime': 'bin/runtime'})

def write_tar(path: Path, entries: list[tuple[str, bytes | str, bytes]]) -> artifacts.Archive:
    with tarfile.open(path, 'w:gz') as stream:
        for name, content, kind in entries:
            info = tarfile.TarInfo(name)
            info.type, info.mode = kind, 0o6777
            if kind == tarfile.REGTYPE:
                assert isinstance(content, bytes)
                info.size = len(content)
                stream.addfile(info, io.BytesIO(content))
            else:
                if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE):
                    assert isinstance(content, str)
                    info.linkname = content
                stream.addfile(info)
    return artifacts.Archive.parse(record(path.read_bytes()))

def make_lock(language: str, packages: list[tuple[str, str]]) -> dict:
    return {'version': 2, 'archives': [], 'architecture': 'amd64', 'layout': 'usr-merged', 'source': 'test', 'language': language,
            'roots': ['coreutils'], 'packages': [{'file': f, 'package': f.split('_')[0], 'version': '1', 'architecture': 'amd64', 'sha256': sha} for f, sha in packages]}

class TempDirTestCase(unittest.TestCase):
    def temp_root(self) -> Path:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        return Path(tmp.name)


class ArchiveTests(TempDirTestCase):
    def test_valid_unpack_and_declaration_lock_validation(self) -> None:
        archive = write_tar((root := self.temp_root()) / 'runtime.tar.gz', [
            ('runtime/bin/real', b'program', tarfile.REGTYPE), ('runtime/bin/runtime', 'real', tarfile.SYMTYPE), ('runtime/LICENSE', b'license', tarfile.REGTYPE)])
        (root / 'rootfs').mkdir()
        artifacts.unpack(archive, root / archive.file, root / 'rootfs')
        cmd = root / 'rootfs/usr/bin/runtime'
        self.assertEqual((cmd.readlink().as_posix(), cmd.read_bytes(), (root / 'rootfs/usr/lib/runtime/LICENSE').read_bytes(), cmd.stat().st_mode & 0o7777),
                         ('../lib/runtime/bin/runtime', b'program', b'license', 0o755))
        self.assertEqual(artifacts.Archive.parse(dict(record(), stripPrefix='jdk-21.0.13+9')).strip_prefix, 'jdk-21.0.13+9')
        for key, val in (('stripPrefix', '../jdk+9'), ('file', 'runtime+9.tar.gz'), ('bin', {'runtime+9': 'bin/runtime'}),
                         ('sizeBytes', True), ('sizeBytes', 0), ('sizeBytes', 1 << 29), ('sha256', 'bad'),
                         ('url', 'http://runtime.example/file'), ('url', 'https://user@runtime.example/file'),
                         ('url', 'https://runtime.example/file?latest=1'), ('target', '../outside'),
                         ('file', '../runtime.tar.gz'), ('stripPrefix', 'a/b'), ('bin', {'../bad': 'bin/runtime'}), ('bin', {'runtime': '../outside'})):
            with self.assertRaises(ValueError):
                artifacts.Archive.parse(dict(record(), **{key: val}))
        for mutation in ('version', 'missing', 'duplicate', 'overlap', 'unknown'):
            data = dict(version=2, architecture='amd64', source='test', archives=[record()], packages=[dict(file='base_1_amd64.deb', sha256='a' * 64)])
            if mutation == 'version':
                data['version'] = 1
            elif mutation == 'missing':
                del data['archives']
            elif mutation == 'duplicate':
                data['archives'].append(record())
            elif mutation == 'overlap':
                data['archives'].append(dict(record(), file='other.tar.gz', target='usr/lib/runtime/other', bin={}))
            else:
                data['archives'][0]['installScript'] = 'run me'
            (lp := self.temp_root() / 'lock.json').write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                artifacts.read_lock(lp)
        (union := self.temp_root() / 'union.json').write_text(json.dumps(dict(version=2, architecture='amd64', source='union', archives=[], packages=[dict(file='base_1_amd64.deb', sha256='a' * 64)])))
        artifacts.read_lock(union)
        with self.assertRaises(ValueError):
            artifacts.read_lock(union, for_build=True)

    def test_host_escape_overwrites_and_limit_rejections(self) -> None:
        bad = (
            [('/runtime/bin/runtime', b'x', tarfile.REGTYPE)], [('runtime/../outside', b'x', tarfile.REGTYPE)],
            [('other/bin/runtime', b'x', tarfile.REGTYPE)], [('runtime/bin/runtime', '/etc/passwd', tarfile.SYMTYPE)],
            [('runtime/bin/runtime', '../../../../outside', tarfile.SYMTYPE)], [('runtime/bin/runtime', 'runtime/LICENSE', tarfile.LNKTYPE)],
            [('runtime/device', b'', tarfile.CHRTYPE)], [('runtime/pipe', b'', tarfile.FIFOTYPE)],
            [('runtime/bin/runtime', b'a', tarfile.REGTYPE), ('runtime/bin/runtime', b'b', tarfile.REGTYPE)],
            [('runtime/bin', '../lib', tarfile.SYMTYPE), ('runtime/bin/runtime', b'x', tarfile.REGTYPE)],
            [('runtime/bin/runtime', 'runtime', tarfile.SYMTYPE)],
        )
        for entries in bad:
            archive = write_tar((root := self.temp_root()) / 'runtime.tar.gz', entries)
            (root / 'rootfs').mkdir()
            with self.assertRaises(ValueError):
                artifacts.unpack(archive, root / archive.file, root / 'rootfs')
            self.assertFalse((root / 'outside').exists())
        for kind in ('target', 'ancestor', 'command'):
            archive = write_tar((root := self.temp_root()) / 'runtime.tar.gz', [('runtime/bin/runtime', b'x', tarfile.REGTYPE)])
            (fs := root / 'rootfs').mkdir()
            if kind == 'ancestor':
                (root / 'outside').mkdir()
                (fs / 'usr').symlink_to(root / 'outside')
            else:
                (fs / 'usr/bin').mkdir(parents=True)
                (fs / 'usr/lib/runtime').mkdir(parents=True) if kind == 'target' else (fs / 'usr/bin/runtime').write_bytes(b'old')
            with self.assertRaises(ValueError):
                artifacts.unpack(archive, root / archive.file, fs)
            if kind == 'command':
                self.assertEqual((fs / 'usr/bin/runtime').read_bytes(), b'old')
        for kind in ('digest', 'size', 'expanded', 'entries'):
            archive = write_tar((root := self.temp_root()) / 'runtime.tar.gz', [('runtime/bin/runtime', b'large', tarfile.REGTYPE)])
            if kind in ('digest', 'size'):
                doc = record((root / archive.file).read_bytes())
                doc['sha256' if kind == 'digest' else 'sizeBytes'] = '0' * 64 if kind == 'digest' else doc['sizeBytes'] + 1
                archive = artifacts.Archive.parse(doc)
            (root / 'rootfs').mkdir()
            with patch.object(artifacts, 'EXPANDED_LIMIT', 1 if kind == 'expanded' else 1024), \
                    patch.object(artifacts, 'ENTRY_LIMIT', 0 if kind == 'entries' else 32), self.assertRaises(ValueError):
                artifacts.unpack(archive, root / archive.file, root / 'rootfs')


class SealAndToolchainsTests(TempDirTestCase):
    def write_lock(self, directory: Path, name: str, doc: dict) -> Path:
        (path := directory / f'{name}.lock.json').write_text(json.dumps(doc))
        return path

    def test_seal_layout_and_conflicts(self) -> None:
        (root := self.temp_root() / 'program').write_bytes(b'trusted binary')
        os.chmod(root, 0o6777)
        os.link(root, root.parent / 'other')
        os.symlink('program', root.parent / 'alias')
        entries = {e['Path']: e for e in rootfs_build.seal(root.parent, 'test fixture')['Entries']}
        self.assertEqual((entries['program']['Mode'], entries['work']['Mode'], entries['alias']['Link'],
                          entries['program']['SHA256'], root.stat().st_nlink, (root.parent / 'other').stat().st_nlink),
                         (0o755, 0o755, 'program', rootfs_build.digest(root), 1, 1))
        self.assertNotIn('.sandbox', entries)
        for special in ('fifo', 'mount'):
            r = self.temp_root()
            os.mkfifo(r / 'fifo') if special == 'fifo' else os.symlink('/tmp', r / 'work')
            with self.assertRaises(ValueError):
                rootfs_build.seal(r, 'fixture')
        (r := self.temp_root() / 'usr/lib64').mkdir(parents=True)
        rootfs_build.apply_layout(r.parents[1], None)
        self.assertFalse((r.parents[1] / 'lib64').exists())
        rootfs_build.apply_layout(r.parents[1], 'usr-merged')
        self.assertEqual((os.readlink(r.parents[1] / 'lib64'), next(e for e in rootfs_build.seal(r.parents[1], 'fixture')['Entries'] if e['Path'] == 'lib64')['Link']), ('usr/lib64', 'usr/lib64'))
        for conflict in ('directory', 'link', 'unknown'):
            (rc := self.temp_root() / 'usr/lib').mkdir(parents=True)
            if conflict == 'directory':
                (rc.parents[1] / 'lib').mkdir()
            elif conflict == 'link':
                (rc.parents[1] / 'lib').symlink_to('/lib')
            with self.assertRaises(ValueError):
                rootfs_build.apply_layout(rc.parents[1], 'unknown' if conflict == 'unknown' else 'usr-merged')

    def test_toolchains_union_locks_prune_and_build(self) -> None:
        root = self.temp_root()
        a = self.write_lock(root, 'c', make_lock('c', [('libc6_1_amd64.deb', 'a' * 64), ('gcc_1_amd64.deb', 'b' * 64)]))
        b = self.write_lock(root, 'cpp', make_lock('cpp', [('libc6_1_amd64.deb', 'a' * 64), ('g++_1_amd64.deb', 'c' * 64)]))
        self.assertEqual([p['file'] for p in toolchains.union([a, b])['packages']], ['g++_1_amd64.deb', 'gcc_1_amd64.deb', 'libc6_1_amd64.deb'])
        with self.assertRaises(ValueError):
            toolchains.union([a, self.write_lock(root, 'cpp-bad', make_lock('cpp', [('libc6_1_amd64.deb', 'f' * 64)]))])
        self.write_lock(bad_dir := self.temp_root(), 'c', make_lock('cpp', []))
        for directory in (bad_dir, self.temp_root()):
            with self.assertRaises(ValueError):
                toolchains.locks(directory)
        (packages := root / 'packages').mkdir()
        for name in ('gcc_1_amd64.deb', 'gcc_0_amd64.deb', 'notes.txt'):
            (packages / name).write_bytes(b'x')
        toolchains.prune(self.write_lock(root, 'prune', make_lock('c', [('gcc_1_amd64.deb', 'b' * 64)])), packages)
        self.assertEqual(sorted(p.name for p in packages.iterdir()), ['gcc_1_amd64.deb', 'notes.txt'])
        self.write_lock(locks_dir := self.temp_root(), 'c', make_lock('c', [('gcc_1_amd64.deb', 'a' * 64)]))
        (root / 'release').mkdir()
        built: list[str] = []
        def fake_build(_lock: Path, _pkgs: Path, output: Path) -> None:
            (output / 'rootfs').mkdir(parents=True)
            (output / 'manifest.json').write_text('{}')
            built.append(output.name)
        with patch.object(toolchains.builder, 'build', fake_build), contextlib.redirect_stdout(io.StringIO()):
            toolchains.build_release(root / 'release', packages, root / 'work', locks_dir)
        self.assertTrue(built == ['c'] and (root / 'release/toolchains/c/rootfs').is_dir())
        (root / 'release2').mkdir()
        with self.assertRaises(FileExistsError):
            toolchains.build_release(root / 'release2', packages, root / 'work', locks_dir)
        found = toolchains.locks()
        self.assertIn('cpp', found)
        toolchains.union(list(found.values()))


if __name__ == '__main__':
    unittest.main()
