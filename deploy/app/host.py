#!/usr/bin/env python3
"""通过既有 systemd 与 MySQL 客户端管理应用，不接触凭据正文。"""

from __future__ import annotations

import gzip
import hashlib
import ipaddress
import json
import os
import re
import selectors
import signal
import subprocess
import time
import urllib.request
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Iterator

from artifacts import PORTS, UNIT, WEB_LISTEN, digest, relative_path, require_match


@contextmanager
def process_group(process: subprocess.Popen[Any]) -> Iterator[subprocess.Popen[Any]]:
    try:
        yield process
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()


def run_logged(argv: list[str], log: Path, *, timeout: float = 45, cwd: Path | None = None,
               env: dict[str, str] | None = None, error_prefix: str = '命令失败') -> None:
    with log.open('xb') as output:
        log.chmod(0o600)
        with process_group(subprocess.Popen(
            argv, cwd=cwd, env=env, stdout=output, stderr=output, start_new_session=True,
        )) as proc:
            if proc.wait(timeout=timeout):
                raise RuntimeError(f'{error_prefix}，详见 {log}')


@dataclass(frozen=True)
class Mysql:
    container: str
    defaultsFile: str
    database: str
    rabbitContainer: str

    def __post_init__(self) -> None:
        for name in (self.container, self.rabbitContainer):
            require_match(name, re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}'), '容器名无效')
        if not isinstance(self.defaultsFile, str) or not self.defaultsFile.startswith('/'):
            raise ValueError('MySQL 客户端配置必须是绝对路径')
        relative_path(self.defaultsFile[1:])
        require_match(self.database, re.compile(r'[a-z][a-z0-9_]{0,47}'), '数据库名无效')

    def client(self, binary: str = 'mysql') -> list[str]:
        return ['docker', 'exec', self.container, binary, '--defaults-extra-file=' + self.defaultsFile]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


class Host:
    def __init__(self, mysql: Mysql, ports: dict[str, int], directory: Path) -> None:
        self.mysql = mysql
        if ports != PORTS:
            raise ValueError('受管服务端口无效')
        self.ports = ports
        self.directory = directory
        self.sequence = max((int(path.name.split('-')[0]) for path in directory.glob('*-command.log')
                             if re.fullmatch(r'[0-9]+-command\.log', path.name)), default=0)

    def command(self, argv: list[str], timeout: float = 45) -> str:
        self.sequence += 1
        log = self.directory / f'{self.sequence:03d}-command.log'
        run_logged(argv, log, timeout=timeout)
        if log.stat().st_size > 1 << 20:
            raise ValueError('命令响应超限，详见 ' + str(log))
        return log.read_text().strip()

    def unit(self, name: str) -> dict[str, str]:
        text = self.command(['systemctl', 'show', name, '-p', 'LoadState', '-p', 'ActiveState', '-p', 'MainPID'])
        result = dict(line.split('=', 1) for line in text.splitlines())
        if result.get('LoadState') != 'loaded':
            raise ValueError('系统服务未安装: ' + name)
        return result

    def node(self) -> dict[str, str | int]:
        state = self.unit('cherry-sandbox-judge.service')
        release = Path('/opt/cherry-oj/current').resolve(strict=True)
        if (release.parent != Path('/opt/cherry-oj/releases') or state.get('ActiveState') != 'active'
                or not state.get('MainPID', '').isdigit() or int(state['MainPID']) <= 0):
            raise ValueError('原生判题节点未在正常运行')
        return {'release': release.name, 'mainPid': int(state['MainPID']), 'activeState': state['ActiveState']}

    def unchanged_node(self, before: dict[str, Any]) -> None:
        if self.node() != before:
            raise ValueError('原生判题节点在应用操作期间发生变化')

    def sql(self, query: str) -> str:
        return self.command(self.mysql.client() + ['-N', '-B', '-r', '-e', query], timeout=20)

    def history(self) -> dict[str, str]:
        query = (
            "SET TRANSACTION READ ONLY; START TRANSACTION; SELECT JSON_OBJECT("
            "'installed_rank',installed_rank,'version',version,'description',description,"
            "'type',type,'script',script,'checksum',checksum,'success',success) FROM "
            f'{self.mysql.database}.flyway_schema_history ORDER BY installed_rank; ROLLBACK;'
        )
        rows = [json.loads(line) for line in self.sql(query).splitlines() if line]
        if not rows or any(type(row.get('success')) is not int or row['success'] != 1 for row in rows):
            raise ValueError('数据库迁移历史缺失或包含失败记录')
        return {'server': hashlib.sha256(json.dumps(rows, sort_keys=True, separators=(',', ':')).encode()).hexdigest()}

    def app_units(self) -> None:
        text = self.command(['systemctl', 'show', UNIT, '-p', 'User', '-p', 'Group',
                             '-p', 'WorkingDirectory', '-p', 'ExecStart'])
        props = dict(line.split('=', 1) for line in text.splitlines())
        if (props.get('User') != 'cherry-server' or props.get('Group') != 'cherry-server'
                or props.get('WorkingDirectory') != '/var/lib/cherry-server'
                or not re.search(r'(?:^|\s)-jar\s+/opt/cherry-server/current/cherry-server\.jar(?:\s|;|$)',
                                 props.get('ExecStart', ''))):
            raise ValueError('系统服务未使用受管单体的账号、数据目录或 current 入口')

    def subscribed(self) -> bool:
        contract = Path(__file__).resolve().parents[2] / 'contracts/task-message.schema.json'
        expected = set(json.loads(contract.read_text())['x-transport']['routingKeys'].values())
        listing = self.command(['docker', 'exec', self.mysql.rabbitContainer, 'rabbitmqctl', '-q',
                                'list_queues', 'name', 'type', 'consumers'], timeout=15)
        active = {p[0] for line in listing.splitlines() if len(p := line.split()) == 3
                  and p[1] == 'quorum' and p[2].isdigit() and int(p[2]) > 0}
        return bool(expected) and expected <= active

    def ready(self) -> None:
        self.health()
        self.listeners()
        self.check_web(self.directory.parent.parent / 'current/web/index.html')
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if self.subscribed() and self.sql(
                    f'SELECT EXISTS(SELECT 1 FROM {self.mysql.database}.judge_node '
                    'WHERE lease_expires_at>UTC_TIMESTAMP(6))') == '1':
                return
            time.sleep(2)
        raise TimeoutError('任务订阅或判题节点租约未就绪')

    def check_web(self, index: Path) -> None:
        # 代理可能把 API 也重写成首页。200 不能证明新 Web 和单体都已生效。
        page = self.get(f'http://{WEB_LISTEN}/')
        if not page or hashlib.sha256(page).hexdigest() != digest(index):
            raise ValueError('代理首页与当前发布不符')
        response = json.loads(self.get(f'http://{WEB_LISTEN}/api/problems?size=1'))
        data = response.get('data') if isinstance(response, dict) else None
        if not isinstance(data, dict) or not isinstance(data.get('items'), list):
            raise ValueError('代理题库响应缺少列表')

    def listeners(self) -> None:
        expected = set(self.ports.values()) | {18080}
        found: set[int] = set()
        for line in self.command(['ss', '-H', '-ltn'], timeout=15).splitlines():
            parts = line.split()
            if len(parts) < 5:
                raise ValueError('无法解析本机 TCP 监听状态')
            address, _, raw_port = parts[3].rpartition(':')
            if not raw_port.isdigit() or int(raw_port) not in expected:
                continue
            ip = ipaddress.ip_address(address.strip('[]'))
            mapped = ip.ipv4_mapped if isinstance(ip, ipaddress.IPv6Address) else None
            if not ip.is_loopback and not (mapped is not None and mapped.is_loopback):
                raise ValueError('应用端口未限制为本机回环: ' + raw_port)
            found.add(int(raw_port))
        if found != expected:
            raise ValueError('应用服务或 Web 缺少约定的本机监听端口')

    def preflight(self) -> dict[str, str | int]:
        self.app_units()
        self.command(['nginx', '-t'])
        # 同时限制容器内的备份进程；仅超时杀死 docker 客户端不能保证其子命令退出。
        self.command(['docker', 'exec', self.mysql.container, 'timeout', '--version'], timeout=15)
        if self.sql('SELECT 1;') != '1':
            raise ValueError('MySQL 客户端检查失败')
        self.history()
        self.ready()
        return self.node()

    def stop(self) -> None:
        self.command(['systemctl', 'stop', UNIT])
        state = self.unit(UNIT)
        if state.get('ActiveState') not in ('inactive', 'failed') or state.get('MainPID') != '0':
            raise RuntimeError('单体未停止')

    def get(self, url: str) -> bytes:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
        with opener.open(url, timeout=3) as response:
            value = response.read((64 << 10) + 1)
            if response.status != 200 or len(value) > 64 << 10:
                raise ValueError('本机健康检查响应失败或超限')
            return value

    def health(self) -> None:
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            state = self.unit(UNIT)
            if state.get('ActiveState') in ('failed', 'inactive'):
                raise RuntimeError('应用服务已经退出: ' + UNIT)
            try:
                if json.loads(self.get(f'http://127.0.0.1:{self.ports["server"]}/actuator/health/readiness')).get('status') == 'UP':
                    return
            except (OSError, ValueError):
                pass
            time.sleep(0.5)
        raise TimeoutError('应用服务健康检查超时: ' + UNIT)

    def start(self) -> None:
        self.app_units()
        self.command(['systemctl', 'start', UNIT])
        self.ready()

    def backup(self) -> str:
        partial = self.directory / 'databases.sql.gz.partial'
        errors = self.directory / 'mysqldump.log'
        argv = [
            'docker', 'exec', self.mysql.container, 'timeout', '-k', '5s', '180s', 'mysqldump',
            '--defaults-extra-file=' + self.mysql.defaultsFile, '--single-transaction', '--no-tablespaces',
            '--databases', self.mysql.database,
        ]
        deadline = time.monotonic() + 180
        total = 0
        with errors.open('xb') as error:
            errors.chmod(0o600)
            proc = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=error, start_new_session=True)
            assert proc.stdout is not None
            try:
                with process_group(proc), selectors.DefaultSelector() as events, gzip.open(partial, 'xb') as output:
                    partial.chmod(0o600)
                    events.register(proc.stdout, selectors.EVENT_READ)
                    while True:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            raise TimeoutError('数据库备份超过180秒')
                        if not events.select(timeout=min(remaining, 1)):
                            continue
                        chunk = os.read(proc.stdout.fileno(), 65536)
                        if not chunk:
                            break
                        total += len(chunk)
                        output.write(chunk)
                    if proc.wait(timeout=max(0.01, deadline - time.monotonic())):
                        raise RuntimeError('数据库备份失败，详见 ' + str(errors))
                    if not total:
                        raise ValueError('数据库备份未产生内容')
            finally:
                proc.stdout.close()
        target = self.directory / 'databases.sql.gz'
        partial.rename(target)
        with target.open('rb') as incoming:
            os.fsync(incoming.fileno())
        return digest(target)

    def settings(self) -> dict[str, str]:
        return asdict(self.mysql)
