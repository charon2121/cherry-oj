"""原生节点系统命令、安装回执核验、发布校验与切换。"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
from pathlib import Path
from typing import Any

import layout

Receipt = dict[str, Any]
ReviewPlan = dict[str, Any]

RELEASE_ID = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}')
OPERATION_SCRIPTS = ('layout.py', 'node.py', 'render.py', 'manage.py', 'verify.py')
REVIEW_FILES = (
    'plan.json', 'executor.conf', 'judge-start.json', 'judge-start.py',
    'health.py', 'judge.json', 'deployment.template.json', *layout.UNITS,
)


def run(*args: str) -> str:
    return subprocess.run(args, check=True, text=True, capture_output=True, timeout=90).stdout.strip()


def systemctl(*args: str) -> str:
    return run('systemctl', *args)


def show_props(unit: str, *props: str) -> dict[str, str]:
    args = [arg for prop in props for arg in ('-p', prop)]
    return dict(line.split('=', 1) for line in systemctl('show', unit, *args).splitlines() if '=' in line)


def unit_conflicts(unit: str, facts: dict[str, str]) -> bool:
    if facts.get('LoadState') == 'not-found':
        return False
    # systemd synthesizes inactive slice objects even when no unit file exists.
    implicit_slice = (
        unit.endswith('.slice') and facts.get('LoadState') == 'loaded'
        and facts.get('ActiveState') == 'inactive' and facts.get('Transient') == 'no'
        and all(facts.get(k) == '' for k in ('FragmentPath', 'DropInPaths', 'ControlGroup'))
    )
    return not implicit_slice


def has_unit_conflict(unit: str) -> bool:
    return unit_conflicts(unit, show_props(
        unit, 'LoadState', 'ActiveState', 'Transient', 'FragmentPath', 'DropInPaths', 'ControlGroup',
    ))


def verify_units() -> None:
    run('systemd-analyze', 'verify', *(str(layout.SYSTEMD / name) for name in layout.UNITS))


def start_services() -> None:
    try:
        systemctl('start', layout.JUDGE_UNIT)
        run('python3', str(layout.ETC / 'health.py'), 'judge')
    except Exception:
        systemctl('stop', *reversed(layout.UNITS[1:]))
        raise


def stop_services() -> None:
    systemctl('stop', *reversed(layout.UNITS[1:]))
    for name in layout.UNITS[1:]:
        if (Path(layout.GROUP) / name).exists():
            raise ValueError('service cgroup remains after stop: ' + name)


def digest(path: Path) -> str:
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def require_single_link_regular_file(path: Path) -> None:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError('expected regular single-link file: ' + str(path))


def require_root_protected_path(path: Path) -> None:
    for item in (path, *path.parents):
        info = item.lstat()
        if info.st_uid != 0 or info.st_mode & 0o022 or stat.S_ISLNK(info.st_mode):
            raise ValueError('not root-protected: ' + str(item))


def require_owned_file(path: Path) -> None:
    require_root_protected_path(path)
    require_single_link_regular_file(path)


def write_receipt(receipt: Receipt) -> None:
    layout.write_json(layout.RECEIPT, receipt, 0o600)


def copy_recorded(src: Path, dst: Path, mode: int, receipt: Receipt) -> None:
    shutil.copyfile(src, dst)
    dst.chmod(mode)
    receipt['files'][str(dst)] = digest(dst)


def verify_backup_unit(name: str, receipt: Receipt) -> Path:
    backup = layout.STATE / 'unit-backup' / name
    require_owned_file(backup)
    expected = receipt['files'][str(layout.SYSTEMD / name)]
    if receipt['files'].get(str(backup)) != expected or digest(backup) != expected:
        raise ValueError('unit backup differs: ' + name)
    return backup


def require_owned_installation(allow_uninstalled: bool = False) -> Receipt:
    require_owned_file(layout.RECEIPT)
    receipt = json.loads(layout.RECEIPT.read_text())
    statuses = ('installed', 'stopped', 'running', 'uninstalled') if allow_uninstalled else ('installed', 'stopped', 'running')
    if receipt.get('version') != 1 or receipt.get('status') not in statuses:
        raise ValueError('no complete owned installation; inspect partial receipt before recovery')
    unit_paths = {str(layout.SYSTEMD / name) for name in layout.UNITS}
    if not unit_paths <= set(receipt.get('files', {})):
        raise ValueError('unit ownership record incomplete')
    for raw_path, expected in receipt['files'].items():
        if receipt['status'] == 'uninstalled' and raw_path in unit_paths:
            continue
        path = Path(raw_path)
        require_owned_file(path)
        if digest(path) != expected:
            raise ValueError('installed file changed; review before operation: ' + raw_path)
    for unit in layout.UNITS:
        if systemctl('show', unit, '-p', 'DropInPaths', '--value'):
            raise ValueError('unreviewed unit drop-in: ' + unit)
    return receipt


def backup_units(receipt: Receipt) -> None:
    directory = layout.STATE / 'unit-backup'
    directory.mkdir(mode=0o700, exist_ok=True)
    require_root_protected_path(directory)
    if not {p.name for p in directory.iterdir()} <= set(layout.UNITS):
        raise ValueError('unknown files in unit backup')
    for name in layout.UNITS:
        source, target = layout.SYSTEMD / name, directory / name
        expected = receipt['files'][str(source)]
        if target.exists() or target.is_symlink():
            verify_backup_unit(name, receipt)
        else:
            with target.open('xb') as stream:
                stream.write(source.read_bytes())
            target.chmod(0o600)
            if digest(target) != expected:
                raise ValueError('unit backup differs: ' + name)
        receipt['files'][str(target)] = expected
    write_receipt(receipt)


def save_operations(receipt: Receipt) -> None:
    operations = layout.STATE / 'operations'
    operations.mkdir(mode=0o700, exist_ok=True)
    source_dir = Path(__file__).resolve().parent
    for name in OPERATION_SCRIPTS:
        copy_recorded(source_dir / name, operations / name, 0o600, receipt)


def read_plan(review: Path) -> ReviewPlan:
    plan = json.loads((review / 'plan.json').read_text())
    if (plan.get('version') != 1 or plan.get('accounts') != layout.accounts(plan.get('parallelism'))
            or plan.get('units') != list(layout.UNITS) or plan.get('startAutomatically') is not False):
        raise ValueError('review plan does not match installer')
    if not isinstance(plan.get('release'), str) or not RELEASE_ID.fullmatch(plan['release']):
        raise ValueError('invalid release id')
    return plan


def check_release(plan: ReviewPlan, source: Path) -> None:
    for name in ('bin/judge', 'libexec/sandbox'):
        require_single_link_regular_file(source / name)
        with (source / name).open('rb') as f:
            header = f.read(20)
        if header[:6] != b'\x7fELF\x02\x01' or header[18:20] != b'\x3e\x00':
            raise ValueError('release binary is not Linux amd64 ELF: ' + name)
    reviewed = plan.get('toolchains')
    if not isinstance(reviewed, dict) or not reviewed:
        raise ValueError('review plan lists no toolchains')
    root = source / 'toolchains'
    if not root.is_dir() or root.is_symlink():
        raise ValueError('release toolchains directory missing')
    present = sorted(p.name for p in root.iterdir())
    if present != sorted(reviewed):
        raise ValueError('release toolchains differ from reviewed plan: ' + ', '.join(present))
    for language, manifest_hash in reviewed.items():
        directory = root / language
        for name in ('manifest.json', 'packages.lock.json'):
            require_single_link_regular_file(directory / name)
        if digest(directory / 'manifest.json') != manifest_hash:
            raise ValueError('release rootfs manifest differs from reviewed plan: ' + language)
        if not (directory / 'rootfs').is_dir() or (directory / 'rootfs').is_symlink():
            raise ValueError('release rootfs directory missing: ' + language)


def place_release(source: Path, release: str) -> Path:
    """复制一个发布并固定属主与权限；发布装好后不再改动（安装布局规则 3）。"""
    target = layout.STATE / 'releases' / release
    shutil.copytree(source, target, symlinks=True)
    for directory, dirs, files in os.walk(target, followlinks=False):
        for path in [Path(directory), *(Path(directory) / n for n in dirs + files)]:
            os.chown(path, 0, 0, follow_symlinks=False)
            if not path.is_symlink():
                path.chmod(stat.S_IMODE(path.lstat().st_mode) & ~0o6022)
    executor = target / 'libexec/sandbox'
    os.chown(executor, 0, layout.JUDGE_UID)
    executor.chmod(0o4754)
    return target


def check_executor() -> None:
    info = layout.EXECUTOR.stat()
    if info.st_uid != 0 or info.st_gid != layout.JUDGE_UID or stat.S_IMODE(info.st_mode) != 0o4754:
        raise ValueError('executor is not installed setuid-root for the judge group')


def write_deployment(review: Path) -> None:
    manifest = json.loads((review / 'deployment.template.json').read_text())
    for record in manifest['files'].values():
        path = Path(record['path'])
        require_owned_file(path)
        record['sha256'] = digest(path)
    layout.write_json(layout.ETC / 'deployment.json', manifest)


def write_config(review: Path, token: str, receipt: Receipt) -> None:
    """按审核材料写 etc/：judge.json 填入令牌，部署清单按当前文件计算摘要，全部摘要记进回执。"""
    for name in ('executor.conf', 'judge-start.json', 'judge-start.py', 'health.py'):
        shutil.copyfile(review / name, layout.ETC / name)
        (layout.ETC / name).chmod(0o644)
    judge = json.loads((review / 'judge.json').read_text())
    judge['judge']['node']['controlToken'] = token
    layout.write_json(layout.ETC / 'judge.json', judge, 0o640)
    os.chown(layout.ETC / 'judge.json', 0, layout.JUDGE_UID)
    write_deployment(review)
    for path in layout.ETC.iterdir():
        receipt['files'][str(path)] = digest(path)


def reviews_directory() -> Path:
    return layout.STATE / 'operations' / 'reviews'


def save_review(review: Path, release: str, receipt: Receipt) -> None:
    directory = reviews_directory()
    directory.mkdir(mode=0o700, exist_ok=True)
    target = directory / release
    target.mkdir(mode=0o700)
    for name in REVIEW_FILES:
        require_single_link_regular_file(review / name)
        copy_recorded(review / name, target / name, 0o600, receipt)


def read_installed_token() -> str:
    return json.loads((layout.ETC / 'judge.json').read_text())['judge']['node']['controlToken']


def recorded_releases(receipt: Receipt) -> list[str]:
    return receipt.setdefault('releases', [receipt['release']])


def switch_release(receipt: Receipt, release: str, token: str, start: bool) -> None:
    """停机切换到一个已装好的发布：重写 etc/、原子改 current，需要时重启。中途失败停在 switching。"""
    review = reviews_directory() / release
    if not (layout.STATE / 'releases' / release).is_dir() or not review.is_dir():
        raise ValueError('release or its saved review is missing: ' + release)
    stop_services()
    receipt['status'] = 'switching'
    write_receipt(receipt)
    link = layout.STATE / 'current.next'
    if link.is_symlink():
        link.unlink()
    link.symlink_to(Path('releases') / release)
    os.replace(link, layout.STATE / 'current')
    check_executor()
    write_config(review, token, receipt)
    receipt['release'], receipt['status'] = release, 'stopped'
    write_receipt(receipt)
    if start:
        start_services()
        receipt['status'] = 'running'
        write_receipt(receipt)
