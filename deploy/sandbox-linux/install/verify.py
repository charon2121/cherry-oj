#!/usr/bin/env python3
"""原生节点运行时验证：隔离冒烟、缺文件拒绝、进程崩溃恢复与最小能力集。"""

from __future__ import annotations

import argparse
import concurrent.futures
import errno
import http.client
import json
import os
import re
import signal
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, TypeVar

import layout
import manage
import node

T = TypeVar('T')
JUDGE_GROUP = Path(layout.JUDGE_GROUP)
JOBS = JUDGE_GROUP / 'jobs'
CAPS_FIELDS = ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb')
# judge 边界集只为它调用的 setuid 执行器保留 8 项能力：CHOWN/DAC_OVERRIDE/KILL/SETGID/SETUID/SETPCAP/SYS_ADMIN/MKNOD。
EXECUTOR_BOUNDING = (1 << 0) | (1 << 1) | (1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 21) | (1 << 27)
REQUIRED_CAPS = ('CAP_SYS_ADMIN', 'CAP_SETUID', 'CAP_SETGID', 'CAP_SETPCAP', 'CAP_CHOWN', 'CAP_DAC_OVERRIDE', 'CAP_MKNOD', 'CAP_KILL')
DROPIN_DIR = Path('/run/systemd/system/cherry-sandbox-judge.service.d')
DROPIN_FILE = DROPIN_DIR / '90-cherry-capability-test.conf'


def trial(source: str, expected: str | None = None, *, submission_id: str = 'native-smoke',
          timeout: int = 60, **limits: int) -> dict[str, Any]:
    case = {'input': '', **({} if expected is None else {'expected': expected})}
    body = dict(
        submissionId=submission_id, problemId='native-probe', languageId='cpp', source=source, mode='trial',
        testcases=[case], limits=dict(cpuNs=1_000_000_000, memoryBytes=64 << 20, clockNs=5_000_000_000, **limits),
    )
    conn = http.client.HTTPConnection('127.0.0.1', 15051, timeout=timeout)
    try:
        conn.request('POST', '/judge', json.dumps(body), {'Content-Type': 'application/json'})
        resp = conn.getresponse()
        data = resp.read(2 << 20)
        assert not resp.read(1) and resp.status == 200, (resp.status, data[:256])
        return json.loads(data)
    finally:
        conn.close()


def wait_for(check: Callable[[], T], message: str, seconds: float = 6.0, interval: float = 0.02) -> T:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if result := check():
            return result
        time.sleep(interval)
    raise AssertionError(message)


def proc_status(path: Path) -> dict[str, str]:
    return dict(line.split(':', 1) for line in path.read_text().splitlines() if ':' in line)


def box_count() -> int:
    return int(dict(line.split('=', 1) for line in (layout.ETC / 'executor.conf').read_text().splitlines()
                    if '=' in line and not line.startswith('#'))['box_count'])


def task_processes() -> list[int]:
    reserved = set(range(layout.PAYLOAD_UID, layout.PAYLOAD_UID + layout.MAX_PARALLELISM)) | set(
        range(layout.INIT_UID, layout.INIT_UID + layout.MAX_PARALLELISM))
    result: list[int] = []
    for path in Path('/proc').glob('[0-9]*/status'):
        try:
            if set(map(int, proc_status(path)['Uid'].split())) & reserved:
                result.append(int(path.parent.name))
        except (FileNotFoundError, ProcessLookupError):
            continue
    return result


def job_groups() -> list[Path]:
    return [p for p in JOBS.iterdir() if p.is_dir()] if JOBS.exists() else []


def clean() -> None:
    assert not job_groups() and not task_processes()
    count = box_count()
    assert sorted(p.name for p in layout.BOXES_ROOT.iterdir()) == sorted(['.lock', *map(str, range(count))])
    for n in range(count):
        assert sorted(p.name for p in (layout.BOXES_ROOT / str(n)).iterdir()) == ['in', 'out']
        assert not any(any((layout.BOXES_ROOT / str(n) / sub).iterdir()) for sub in ('in', 'out'))


def unit_state(unit: str = layout.JUDGE_UNIT) -> str:
    return node.systemctl('show', unit, '-p', 'ActiveState', '--value')


def stop_units() -> None:
    node.systemctl('stop', *reversed(layout.UNITS[1:]))


def find_pid(match_exe: Callable[[str], bool], pids: list[int] | None = None) -> int | None:
    candidates = [Path('/proc', str(p), 'exe') for p in pids] if pids is not None else list(Path('/proc').glob('[0-9]*/exe'))
    for path in candidates:
        try:
            if match_exe(os.readlink(path)):
                return int(path.parent.name)
        except (FileNotFoundError, ProcessLookupError):
            continue
    return None


def verify_native() -> None:
    assert os.geteuid() == 0
    pid = node.systemctl('show', layout.JUDGE_UNIT, '-p', 'MainPID', '--value')
    service_rows = list(Path('/proc', pid, 'task').glob('*/status'))
    for row in service_rows:
        v = proc_status(row)
        assert v['Uid'].split() == [str(layout.JUDGE_UID)] * 4 and v['Gid'].split() == [str(layout.JUDGE_UID)] * 4
        assert all(int(v[k], 16) == 0 for k in CAPS_FIELDS if k != 'CapBnd')
        assert int(v['CapBnd'], 16) == EXECUTOR_BOUNDING, v['CapBnd']
    clean()
    source = '#include <unistd.h>\n#include <cstdio>\nint main(){puts("native isolation OK");fflush(stdout);sleep(2);return 0;}\n'
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(trial, source, 'native isolation OK\n')
        count = box_count()
        assert 1 <= count <= layout.MAX_PARALLELISM

        def observe_run() -> tuple[list[Path], list[tuple[str, str, dict[str, str]]], int] | None:
            groups, rows = job_groups(), []
            try:
                for g in groups:
                    for p in (g / 'cgroup.procs').read_text().split():
                        exe = os.readlink(f'/proc/{p}/exe')
                        rows.extend((p, exe, proc_status(t)) for t in Path('/proc', p, 'task').glob('*/status'))
            except (FileNotFoundError, ProcessLookupError):
                return None
            except OSError as error:
                if error.errno != errno.ENODEV:
                    raise
                return None
            if not any(r[1].startswith('/work/') for r in rows):
                return None
            uids = {int(v['Uid'].split()[0]) for _, _, v in rows}
            slot = next((s for s in range(count) if uids == {layout.PAYLOAD_UID + s, layout.INIT_UID + s}), None)
            restricted = all(all(int(v[k], 16) == 0 for k in CAPS_FIELDS) and v['NoNewPrivs'].strip() == '1'
                             and v['Seccomp'].strip() == '2' for _, _, v in rows)
            return (groups, rows, slot) if slot is not None and restricted else None

        groups, rows, slot = wait_for(observe_run, 'fully restricted run-phase task not observed', 30, 0.01)
        for _, _, v in rows:
            uid = v['Uid'].split()[0]
            assert v['Uid'].split() == [uid] * 4 and v['Gid'].split() == [uid] * 4
        for p in {p for p, _, _ in rows}:
            for name in ('mnt', 'pid', 'net', 'ipc', 'uts', 'cgroup'):
                assert os.readlink(f'/proc/{p}/ns/{name}') != os.readlink(f'/proc/self/ns/{name}')
            mounts = Path(f'/proc/{p}/mountinfo').read_text().splitlines()
            for target in ('/', '/proc', '/dev'):
                opts = [line.split()[5].split(',') for line in mounts if line.split()[4] == target]
                assert len(opts) == 1 and 'ro' in opts[0], target
        assert (groups[0] / 'memory.swap.max').read_text().strip() == '0'
        result = future.result(timeout=40)
        assert result['verdict'] == 'AC', result
    print(json.dumps(dict(
        result='PASS', serviceThreads={'cherry-sandbox-judge': len(service_rows)}, taskThreads=len(rows),
        taskUIDs=[layout.PAYLOAD_UID + slot, layout.INIT_UID + slot], capabilities=0, noNewPrivileges=1,
        namespaces=6, readOnlyMounts=3, runCpuNs=result['cpuNs'], runMemoryBytes=result['memoryBytes'],
    )))
    clean()
    print('No task processes, execution cgroups or workspace files remain.')


def verify_lifecycle(case: str) -> None:
    node.require_owned_installation()
    manifest_path = layout.ETC / 'deployment.json'
    identity, manifest = node.digest(manifest_path), json.loads(manifest_path.read_text())
    rootfs = sorted(k for k in manifest['files'] if k.startswith('toolchain.') and k.endswith('.manifest'))[0]
    key = {'executor-config': 'executorConfig', 'rootfs-manifest': rootfs, 'executor-binary': 'executor'}[case]
    path = Path(manifest['files'][key]['path'])
    assert node.digest(path) == manifest['files'][key]['sha256']
    saved = path.with_name(path.name + '.missing-test')
    if saved.exists() or saved.is_symlink():
        raise RuntimeError('test backup already exists')
    manage.operate('stop')
    moved = False
    try:
        path.rename(saved)
        moved = True
        subprocess.run(['systemctl', 'start', '--no-block', layout.JUDGE_UNIT], check=True, timeout=5)
        result = wait_for(
            lambda: {u: unit_state(u) for u in layout.UNITS[1:]} if unit_state() == 'failed' else None,
            f'services did not fail closed ({unit_state()})', 35, 0.2,
        )
        print(json.dumps(dict(case=case, result='PASS', states=result)), flush=True)
    finally:
        stop_units()
        if moved:
            assert not path.exists() and node.digest(saved) == manifest['files'][key]['sha256']
            saved.rename(path)
        assert node.digest(manifest_path) == identity
        node.require_owned_installation()
        manage.operate('start')
    assert all(unit_state(u) == 'active' for u in layout.UNITS[1:])
    print('Original files/identity restored; judge healthy.', flush=True)


def kill_process(pid: int, exe: Path, uid: int, cgroup: Path) -> int:
    assert pid > 1
    fd = os.pidfd_open(pid)
    try:
        proc = Path('/proc', str(pid))
        assert Path(os.readlink(proc / 'exe')) == exe
        assert proc_status(proc / 'status')['Uid'].split() == [str(uid)] * 4
        assert (proc / 'cgroup').read_text().strip().removeprefix('0::') == str(cgroup).removeprefix('/sys/fs/cgroup')
        signal.pidfd_send_signal(fd, signal.SIGKILL)
        return pid
    finally:
        os.close(fd)


def verify_faults(case: str) -> None:
    node.require_owned_installation()
    assert not job_groups() and not task_processes(), 'node must be idle'
    assert trial('int main(){return 0;}', submission_id='native-fault', timeout=30, clockNs=20_000_000_000)['verdict'] == 'RAN'
    before = {p.name for p in layout.BLOBS_ROOT.iterdir()}
    manifest_hash, executor_bin, started, outcome = node.digest(layout.ETC / 'deployment.json'), layout.EXECUTOR.resolve(), time.monotonic(), None
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(trial, '#include <unistd.h>\nint main(){fork();sleep(15);return 0;}\n',
                                 submission_id='native-fault', timeout=30, clockNs=20_000_000_000)
            payload = wait_for(lambda: find_pid(lambda e: e.startswith('/work/'), task_processes()), 'payload did not reach execution', 10)
            if case == 'executor':
                killed = kill_process(wait_for(lambda: find_pid(lambda e: Path(e) == executor_bin), 'executor not observed'),
                                      executor_bin, 0, JUDGE_GROUP / 'supervisor')
            else:
                pid = int(node.systemctl('show', layout.JUDGE_UNIT, '-p', 'MainPID', '--value'))
                killed = kill_process(pid, (layout.STATE / 'current/bin/judge').resolve(), layout.JUDGE_UID, JUDGE_GROUP / 'supervisor')
            wait_for(lambda: not task_processes() and (case == 'executor' or not job_groups()), 'tasks survived service crash')
            cleanup_seconds = time.monotonic() - started
            try:
                assert future.result(timeout=8)['verdict'] == 'SE'
                outcome = 'SE'
            except (OSError, http.client.HTTPException) as error:
                outcome = type(error).__name__
    finally:
        stop_units()
        for path in layout.BLOBS_ROOT.iterdir():
            if path.name not in before:
                assert re.fullmatch(r'(\.pending-)?[a-zA-Z0-9_-]+', path.name), path.name
                path.unlink()
        manage.operate('start')
        assert node.digest(layout.ETC / 'deployment.json') == manifest_hash
    assert trial('int main(){return 0;}', submission_id='native-fault', timeout=30, clockNs=20_000_000_000)['verdict'] == 'RAN'
    clean()
    assert {p.name for p in layout.BLOBS_ROOT.iterdir()} == before
    print(json.dumps(dict(test=case, result='PASS', killedPID=killed, observedPayload=payload, requestOutcome=outcome,
                          cleanupSeconds=round(cleanup_seconds, 3), deployment=manifest_hash, recovered='RAN')), flush=True)


def verify_capabilities() -> None:
    sys.path.insert(0, str(layout.ETC))
    import health  # type: ignore[import-not-found]

    def configure(caps: tuple[str, ...]) -> str:
        content = '[Service]\nCapabilityBoundingSet=\nCapabilityBoundingSet=' + ' '.join(caps) + '\n'
        DROPIN_FILE.write_text(content)
        DROPIN_FILE.chmod(0o644)
        node.systemctl('daemon-reload')
        return content

    def start_obs() -> dict[str, Any]:
        vals = node.show_props(layout.JUDGE_UNIT, 'InvocationID', 'ExecMainStartTimestampMonotonic')
        return dict(invocationID=vals.get('InvocationID', ''),
                    mainStartedNs=int(vals.get('ExecMainStartTimestampMonotonic', '0')) * 1000)

    def reset_failure() -> None:
        state = unit_state()
        assert state in ('inactive', 'failed'), state
        if state == 'failed':
            node.systemctl('reset-failed', layout.JUDGE_UNIT)

    def probe() -> tuple[bool, dict[str, Any]]:
        before = start_obs()
        reset_failure()
        subprocess.run(['systemctl', 'start', '--no-block', layout.JUDGE_UNIT], capture_output=True, timeout=10)
        ready = wait_for(lambda: False if unit_state() == 'failed' else (True if health.ready('judge') else None),
                         'sandbox did not reach a definitive state', 45, 0.05)
        obs = start_obs()
        assert re.fullmatch('[0-9a-f]{32}', obs['invocationID']) and obs['invocationID'] != before['invocationID']
        assert obs['mainStartedNs'] > before['mainStartedNs'], (before, obs)
        return ready, obs

    node.require_owned_installation()
    assert not DROPIN_DIR.exists() and not DROPIN_DIR.is_symlink()
    clean()
    manage.operate('stop')
    DROPIN_DIR.mkdir(mode=0o755)
    content = None
    try:
        content = configure(REQUIRED_CAPS)
        ready, obs = probe()
        assert ready, 'reduced set failed startup'
        source = ('#include <unistd.h>\n#include <fcntl.h>\n#include <cstdio>\nint main(){int f=open("proof",O_CREAT|O_WRONLY,0600);'
                  'if(f<0)return 2;write(f,"cap-test",8);close(f);if(!fork()){sleep(10);return 0;}puts("cap-test");return 0;}\n')
        started = time.monotonic()
        assert trial(source, 'cap-test\n')['verdict'] == 'AC'
        assert time.monotonic() - started < 9, 'a sleeping descendant held the execution open'
        clean()
        print(json.dumps(dict(test='eight-capability-set', result='PASS', compiledArtifact=True,
                              workspaceWrite=True, descendantsReaped=True, **obs)), flush=True)
        stop_units()
        for excluded in REQUIRED_CAPS:
            content = configure(tuple(c for c in REQUIRED_CAPS if c != excluded))
            ready, obs = probe()
            assert not ready, 'capability may be redundant: ' + excluded
            assert node.systemctl('show', layout.JUDGE_UNIT, '-p', 'Result', '--value') != 'start-limit-hit'
            print(json.dumps(dict(test='remove-capability', removed=excluded, startup='REFUSED', **obs)), flush=True)
            stop_units()
    finally:
        stop_units()
        if DROPIN_FILE.exists():
            assert DROPIN_FILE.read_text() == content
            DROPIN_FILE.unlink()
        DROPIN_DIR.rmdir()
        node.systemctl('daemon-reload')
        node.require_owned_installation()
        reset_failure()
        manage.operate('start')
    print('Original deployment restored; no judge registration under temporary policy.', flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('native')
    sub.add_parser('lifecycle').add_argument('--case', required=True, choices=('executor-config', 'rootfs-manifest', 'executor-binary'))
    sub.add_parser('faults').add_argument('--case', required=True, choices=('judge', 'executor'))
    sub.add_parser('capabilities')
    args = parser.parse_args()
    {'native': verify_native, 'lifecycle': lambda: verify_lifecycle(args.case),
     'faults': lambda: verify_faults(args.case), 'capabilities': verify_capabilities}[args.command]()
    return 0


if __name__ == '__main__':
    sys.exit(main())
