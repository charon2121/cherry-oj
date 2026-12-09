"""包下载、归档校验、断点续传与依赖闭包解析测试。"""

from __future__ import annotations

import hashlib
import io
import json
import lzma
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

import download as module
import lock
from artifacts import Archive


def fake_response(*, status: int = 200, side_effect: object = None, return_value: object = None) -> Mock:
    resp = Mock(status=status)
    resp.__enter__, resp.__exit__ = Mock(return_value=resp), Mock(return_value=False)
    if side_effect is not None:
        resp.read.side_effect = side_effect
    elif return_value is not None:
        resp.read.return_value = return_value
    return resp


def make_lock(root: Path, content: bytes = b'locked-package', packages: list[dict] | None = None) -> tuple[Path, dict]:
    pkg = dict(package='cpp', version='1', architecture='amd64', file='cpp_1_amd64.deb',
               sha256=hashlib.sha256(content).hexdigest())
    path = root / 'lock.json'
    path.write_text(json.dumps(dict(version=2, architecture='amd64', source='test', archives=[],
                                    packages=packages if packages is not None else [pkg])))
    return path, pkg


def stanza(name: str, version: str, depends: str = '', pre: str = '', provides: str = '', arch: str = 'amd64') -> dict[str, str]:
    return {
        'Package': name, 'Version': version, 'Architecture': arch,
        'Filename': f'pool/main/{name[0]}/{name}/{name}_{version}_{arch}.deb', 'SHA256': '0' * 64,
        **({'Depends': depends} if depends else {}),
        **({'Pre-Depends': pre} if pre else {}),
        **({'Provides': provides} if provides else {}),
    }


class DownloadTests(unittest.TestCase):
    def temp_root(self) -> Path:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        return Path(tmp.name)

    def test_runtime_archive_requires_exact_size_digest_and_https_redirects(self) -> None:
        content = b'locked-runtime'
        for kind in ('valid', 'short', 'long', 'hash'):
            with self.subTest(kind=kind):
                root = self.temp_root()
                archive = Archive.parse(dict(
                    file='runtime.tar.gz', url='https://runtime.example/runtime.tar.gz',
                    sha256=hashlib.sha256(content).hexdigest(), sizeBytes=len(content),
                    stripPrefix='runtime', target='usr/lib/runtime', bin={},
                ))
                body = {'valid': content, 'short': content[:-1], 'long': content + b'x', 'hash': b'x' * len(content)}[kind]
                opener = Mock()
                opener.open.return_value = io.BytesIO(body)
                with patch.object(module.urllib.request, 'build_opener', return_value=opener):
                    if kind == 'valid':
                        module.download_archive(archive, root, False)
                        self.assertEqual((root / archive.file).read_bytes(), content)
                        module.download_archive(archive, root, True)
                        opener.open.assert_called_once_with(archive.url, timeout=30)
                    else:
                        with self.assertRaises(ValueError):
                            module.download_archive(archive, root, False)
                        self.assertEqual(list(root.iterdir()), [])
        with self.assertRaises(ValueError):
            module.HTTPSRedirect().redirect_request(None, None, 302, '', {}, 'http://runtime.example/runtime.tar.gz')

    def test_archive_path_base_selection_and_verified_download(self) -> None:
        pkg = dict(package='cpp', version='4:13.2.0-7ubuntu1', architecture='amd64')
        self.assertEqual(str(module.archive_path(pkg, 'pool/main/g/gcc-defaults/cpp_13.2.0-7ubuntu1_amd64.deb')),
                         'pool/main/g/gcc-defaults/cpp_13.2.0-7ubuntu1_amd64.deb')
        for bad in ('/etc/passwd', 'pool/../../bad/file.deb'):
            with self.assertRaises(ValueError):
                module.archive_path(dict(package='cpp', version='1', architecture='amd64'), bad)
        root = self.temp_root()
        lock_path, pkg = make_lock(root)
        index = lzma.compress(b'Package: cpp\r\nFilename: pool/main/c/cpp/current.deb')
        open_url = Mock(side_effect=lambda url, **_: io.BytesIO(index if url.endswith('.xz') else b'locked-package'))
        with patch.object(module.urllib.request, 'urlopen', open_url), redirect_stdout(io.StringIO()) as log:
            module.download(lock_path, root / 'packages', base=module.SNAPSHOT)
        urls = [c.args[0] for c in open_url.call_args_list]
        self.assertTrue(all(u.startswith(module.SNAPSHOT) for u in urls))
        self.assertIn(module.SNAPSHOT + 'pool/main/c/cpp/' + pkg['file'], urls)
        self.assertEqual((root / 'packages' / pkg['file']).read_bytes(), b'locked-package')
        self.assertEqual(log.getvalue(), 'verified ' + pkg['file'] + '\n')

    def test_download_failures_and_resume_rejections(self) -> None:
        class Oversize(bytes):
            def __len__(self) -> int:
                return (100 << 20) + 1

        cases = (
            ('http', urllib.error.HTTPError, Mock(side_effect=urllib.error.HTTPError(module.BASE, 404, 'missing', {}, None))),
            ('body', TimeoutError, Mock(return_value=fake_response(side_effect=TimeoutError('stalled')))),
            ('hash', ValueError, Mock(return_value=io.BytesIO(b'wrong-package'))),
            ('oversize', ValueError, Mock(return_value=fake_response(return_value=Oversize(b'x')))),
        )
        for kind, expected, open_url in cases:
            with self.subTest(kind=kind):
                root = self.temp_root()
                lock_path, _ = make_lock(root)
                with patch.object(module, 'locations', return_value={'cpp': 'pool/main/c/cpp/current.deb'}), \
                        patch.object(module.urllib.request, 'urlopen', open_url), self.assertRaises(expected):
                    module.download(lock_path, root / 'packages')

        for kind in ('symlink', 'hash', 'name'):
            with self.subTest(resume=kind):
                root = self.temp_root()
                lock_path, pkg = make_lock(root)
                output = root / 'packages'
                output.mkdir()
                target = output / pkg['file']
                if kind == 'symlink':
                    target.symlink_to(root / 'outside')
                elif kind == 'hash':
                    target.write_bytes(b'wrong')
                else:
                    pkg['file'] = '../outside'
                    make_lock(root, packages=[pkg])
                open_url = Mock()
                with patch.object(module, 'locations', return_value={'cpp': 'pool/main/c/cpp/current.deb'}), \
                        patch.object(module.urllib.request, 'urlopen', open_url), self.assertRaises(ValueError):
                    module.download(lock_path, output, resume=True)
                open_url.assert_not_called()


class LockTests(unittest.TestCase):
    def test_dpkg_ordering_constraints_and_relations(self) -> None:
        cases = (
            ('1.0', '1.0', 0), ('1:1.0', '2.0', 1), ('1.0~rc1', '1.0', -1), ('1.10', '1.9', 1),
            ('13.3.0-6ubuntu2~24.04.1', '13.3.0-6ubuntu2', -1), ('2.42-4ubuntu2.10', '2.42-4ubuntu2.9', 1),
            ('1.0a', '1.0+', -1), ('4:13.2.0-7ubuntu1', '13.3.0-6', 1),
        )
        for a, b, want in cases:
            self.assertEqual((lock.compare_versions(a, b), lock.compare_versions(b, a)), (want, -want), (a, b))
        self.assertTrue(lock.satisfies('2.39-0ubuntu8.8', '>=', '2.38'))
        self.assertFalse(lock.satisfies('2.39', '<<', '2.39'))
        self.assertTrue(lock.satisfies('anything', None, None))
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp) / 'Packages.xz'
            index.write_bytes(lzma.compress(b'Package: gcc\nDepends: libc6,\n libgcc-s1\n'))
            self.assertEqual(lock.read_index(index), [{'Package': 'gcc', 'Depends': 'libc6,\nlibgcc-s1'}])
        self.assertEqual(
            lock.parse_relations('libc6 (>= 2.34), gcc:any | clang [amd64], python3:any <!nocheck>'),
            [[('libc6', '>=', '2.34')], [('gcc', None, None), ('clang', None, None)], [('python3', None, None)]],
        )
        with self.assertRaises(ValueError):
            lock.parse_relations('Bad Name')

    def test_closure_resolution_and_lock_document(self) -> None:
        idx = lock.Index([stanza('g++', '1', depends='libstdc++-dev'), stanza('libstdc++-dev', '1', pre='libc6'),
                          stanza('libc6', '2'), stanza('unrelated', '1')])
        self.assertEqual(lock.resolve(idx, ['g++'])[1], [])
        self.assertEqual(set(lock.resolve(idx, ['g++'])[0]), {'g++', 'libstdc++-dev', 'libc6'})
        idx = lock.Index([stanza('libc6', '2.39-0ubuntu8.4'), stanza('libc6', '2.39-0ubuntu8.8'), stanza('libc6', '9', arch='i386')])
        self.assertEqual(lock.resolve(idx, ['libc6'])[0]['libc6']['Version'], '2.39-0ubuntu8.8')
        idx = lock.Index([stanza('tool', '1', depends='awk-a | awk-b'), stanza('awk-a', '1'), stanza('awk-b', '1')])
        chosen, notes = lock.resolve(idx, ['tool'])
        self.assertTrue('awk-a' in chosen and 'awk-b' not in chosen and len(notes) == 1)
        self.assertNotIn('awk-a', lock.resolve(idx, ['awk-b', 'tool'])[0])
        idx = lock.Index([stanza('tool', '1', depends='c-compiler'), stanza('zcc', '1', provides='c-compiler'),
                          stanza('acc', '1', provides='c-compiler')])
        chosen, notes = lock.resolve(idx, ['tool'])
        self.assertTrue('acc' in chosen and len(notes) == 1)
        idx = lock.Index([stanza('tool', '1', depends='libc6 (>= 3)'), stanza('libc6', '2')])
        for roots in (['tool'], ['missing']):
            with self.assertRaises(ValueError):
                lock.resolve(idx, roots)
        chosen, _ = lock.resolve(lock.Index([stanza('cpp', '4:13.2.0-7ubuntu1')]), ['cpp'])
        doc = lock.lock_document('cpp', ['cpp'], chosen, 'https://snapshot.example/', ('main',))
        self.assertEqual(doc['packages'][0]['file'], 'cpp_4%3a13.2.0-7ubuntu1_amd64.deb')
        self.assertEqual((doc['version'], doc['architecture'], doc['layout'], doc['archives'], doc['language']),
                         (2, 'amd64', 'usr-merged', [], 'cpp'))


if __name__ == '__main__':
    unittest.main()
