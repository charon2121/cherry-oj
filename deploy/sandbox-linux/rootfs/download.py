#!/usr/bin/env python3
"""Download locked Ubuntu packages; indexes locate files, the reviewed SHA256 authorizes bytes."""

from __future__ import annotations

import argparse
import hashlib
import io
import lzma
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath
from typing import Any

from artifacts import Archive, digest, read_lock

BASE = 'https://archive.ubuntu.com/ubuntu/'
SNAPSHOT = 'https://snapshot.ubuntu.com/ubuntu/20260910T000000Z/'
SUITES = ('noble', 'noble-updates')
TIMEOUT_SECONDS = 30


def package_stanzas(lines: Iterable[str]) -> Iterator[dict[str, str]]:
    """逐条读取 Ubuntu Packages 索引，也保留依赖字段的续行。"""
    fields, key = {}, ''
    for line in lines:
        line = line.rstrip('\r\n')
        if not line:
            if fields:
                yield fields
            fields, key = {}, ''
        elif line[0].isspace():
            if key:
                fields[key] += '\n' + line.strip()
        else:
            key, _, value = line.partition(':')
            fields[key] = value.strip()
    if fields:
        yield fields


def fetch_stanzas(base: str, suite: str, component: str = 'main', *, open_url: Any = urllib.request.urlopen,
                  max_bytes: int = 32 << 20, attempts: int = 1,
                  sleep: Callable[[float], None] = time.sleep) -> list[dict[str, str]]:
    url, body = f'{base}dists/{suite}/{component}/binary-amd64/Packages.xz', b''
    for attempt in range(1, attempts + 1):
        try:
            with open_url(url, timeout=TIMEOUT_SECONDS) as response:
                body = response.read(max_bytes + 1)
            break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if (isinstance(error, urllib.error.HTTPError) and error.code < 500) or attempt == attempts:
                raise
            sleep(5 * attempt)
    if len(body) > max_bytes:
        raise ValueError(f'package index too large: {url}')
    with lzma.open(io.BytesIO(body), 'rt', encoding='utf-8') as stream:
        return list(package_stanzas(stream))


def locations(open_url: Any = urllib.request.urlopen, base: str = BASE, attempts: int = 1) -> dict[str, str]:
    result: dict[str, str] = {}
    for suite in SUITES:
        for fields in fetch_stanzas(base, suite, open_url=open_url, attempts=attempts):
            if 'Package' in fields and 'Filename' in fields:
                result[fields['Package']] = fields['Filename']
    return result


def archive_path(package: dict[str, str], location: str) -> PurePosixPath:
    version = package['version'].split(':', 1)[-1]
    name = f"{package['package']}_{version}_{package['architecture']}.deb"
    path = PurePosixPath(location).parent / name
    if path.parts[0] != 'pool' or '..' in path.parts or PurePosixPath(name).name != name:
        raise ValueError('unsafe archive location')
    return path


class HTTPSRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: urllib.request.Request, fp: Any, code: int, msg: str,
                         headers: Any, newurl: str) -> urllib.request.Request | None:
        if urllib.parse.urlsplit(newurl).scheme != 'https':
            raise ValueError('归档跳转必须继续使用 HTTPS')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _fetch_verified(url: str, target: Path, *, expected_sha256: str, max_bytes: int, open_url: Any,
                    exact_size: int | None = None, attempts: int = 1) -> None:
    for attempt in range(1, attempts + 1):
        hasher, total = hashlib.sha256(), 0
        try:
            with open_url(url, timeout=TIMEOUT_SECONDS) as response, target.open('xb') as stream:
                while chunk := response.read(64 << 10):
                    total += len(chunk)
                    if total > max_bytes:
                        raise ValueError('download exceeds size limit: ' + target.name)
                    hasher.update(chunk)
                    stream.write(chunk)
            break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            target.unlink(missing_ok=True)
            if (isinstance(error, urllib.error.HTTPError) and error.code < 500) or attempt == attempts:
                raise
            time.sleep(2 * attempt)
    if (exact_size is not None and total != exact_size) or hasher.hexdigest() != expected_sha256:
        raise ValueError('locked package digest or size mismatch: ' + target.name)


def download_archive(archive: Archive, output: Path, resume: bool) -> str:
    target = output / archive.file
    if target.exists() or target.is_symlink():
        if not resume:
            raise ValueError('拒绝已有归档: ' + archive.file)
        archive.verify(target)
        return archive.file
    opener = urllib.request.build_opener(HTTPSRedirect())
    with tempfile.TemporaryDirectory(prefix='.archive-', dir=output) as scratch:
        staged = Path(scratch) / archive.file
        _fetch_verified(archive.url, staged, expected_sha256=archive.sha256, max_bytes=archive.size_bytes,
                        exact_size=archive.size_bytes, open_url=opener.open)
        archive.verify(staged)
        staged.rename(target)
    return archive.file


def download(lock: Path, output: Path, resume: bool = False, address_failover: bool = False, base: str = BASE) -> None:
    attempts = 3 if address_failover else 1
    open_url = urllib.request.urlopen
    document = read_lock(lock)
    packages = document['packages']
    output.mkdir(mode=0o755, exist_ok=resume)
    if output.is_symlink():
        raise ValueError('output must not be a symlink')
    missing = [p for p in packages if not (output / p['file']).exists()]
    paths = locations(open_url, base, attempts=attempts) if missing else {}

    def fetch(package: dict[str, str]) -> str:
        filename = package['file']
        target = output / filename
        if target.exists() or target.is_symlink():
            if not resume or target.is_symlink() or not target.is_file():
                raise ValueError('refusing existing output: ' + filename)
            if digest(target) != package['sha256']:
                raise ValueError('existing package differs: ' + filename)
            return filename
        url = base + urllib.parse.quote(str(archive_path(package, paths[package['package']])))
        _fetch_verified(url, target, expected_sha256=package['sha256'], max_bytes=100 << 20,
                        open_url=open_url, attempts=attempts)
        return filename

    with ThreadPoolExecutor(max_workers=4) as workers:
        for filename in workers.map(fetch, packages):
            print('verified ' + filename, flush=True)
    for value in document['archives']:
        print('verified ' + download_archive(Archive.parse(value), output, resume), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--lock', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--resume', action='store_true', help='reuse only already hash-verified files')
    parser.add_argument('--address-failover', action='store_true', help='retry transient network failures up to 3 times')
    args = parser.parse_args()
    download(args.lock, args.output, args.resume, args.address_failover, SNAPSHOT)
