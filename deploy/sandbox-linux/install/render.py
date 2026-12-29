#!/usr/bin/env python3
"""生成原生判题节点的审核材料，不修改系统文件或服务。"""

from __future__ import annotations

import argparse
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import urlsplit

from layout import (accounts, BLOBS_ROOT, BOXES_ROOT, ETC, EXECUTOR, INIT_UID, JUDGE_DATA,
                    JUDGE_GROUP, JUDGE_UID, PAYLOAD_UID, STATE, UNITS, write_json)


def origin(value: str) -> str:
    parsed = urlsplit(value)
    if (parsed.scheme not in ('http', 'https') or not parsed.hostname or
            parsed.username or parsed.password or parsed.path not in ('', '/') or
            parsed.query or parsed.fragment):
        raise ValueError('control/advertise URL must be an HTTP(S) origin')
    # Initial deployment only permits tunnel endpoints; never exposes judge publicly.
    if parsed.hostname != '127.0.0.1':
        raise ValueError('initial deployment requires explicit loopback tunnel endpoints')
    return value


LANGUAGE = re.compile(r'[a-z][a-z0-9-]{0,31}')


def render(output: Path, release: str, node_id: str, control_url: str, advertise_url: str,
           toolchains: dict[str, str], parallelism: int = 1, *, queue_size: int = 4,
           heartbeat_interval: str | None = None, log_level: str | None = None) -> None:
    """toolchains：语言编号 → 该语言 rootfs 清单（manifest.json）的 SHA256，每门语言一棵独立的 rootfs。"""
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}', release):
        raise ValueError('invalid release')
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}', node_id):
        raise ValueError('invalid node id')
    if not toolchains:
        raise ValueError('at least one toolchain required')
    for language, manifest_hash in toolchains.items():
        if not LANGUAGE.fullmatch(language) or not re.fullmatch('[0-9a-f]{64}', manifest_hash):
            raise ValueError('toolchain needs a language id and its rootfs manifest SHA256: ' + language)
    languages = sorted(toolchains)
    control_url, advertise_url = origin(control_url), origin(advertise_url)
    node_accounts = accounts(parallelism)
    output.mkdir(mode=0o700)
    source = Path(__file__).resolve().parent
    for name in UNITS:
        shutil.copyfile(source.parent / 'systemd' / name, output / name)
    for name in ('judge-start.py', 'health.py'):
        shutil.copyfile(source / name, output / name)
    root = STATE / 'releases' / release
    # 每次执行占用一个 box；执行层的并发数与执行器的 box 数从 parallelism 这一个值渲染，不能各写各的。
    # toolchains 经过 current：切换发布只改 current，执行器的受信配置不用跟着改（docs/protocols/install-layout.md）。
    executor = '\n'.join([
        'toolchains=' + str(STATE / 'current' / 'toolchains'), 'boxes=' + str(BOXES_ROOT), 'cgroup=' + JUDGE_GROUP + '/jobs',
        'box_count=' + str(parallelism), f'service_uid={JUDGE_UID}', f'service_gid={JUDGE_UID}',
        f'payload_uid={PAYLOAD_UID}', f'payload_gid={PAYLOAD_UID}', f'init_uid={INIT_UID}', f'init_gid={INIT_UID}']) + '\n'
    (output / 'executor.conf').write_text(executor)
    (output / 'executor.conf').chmod(0o644)
    # 启动脚本逐门核对 rootfs 与清单；路径是这个发布的真实目录，摘要绑定审核过的清单。
    start = dict(group=JUDGE_GROUP, toolchains=[
        dict(language=language, rootfs=str(root / 'toolchains' / language / 'rootfs'),
             manifest=str(root / 'toolchains' / language / 'manifest.json'), manifestSha256=toolchains[language])
        for language in languages],
                 command=[str(STATE / 'current/bin/judge'), '-config', str(ETC / 'judge.json')])
    judge = dict(logging=dict(path=str(JUDGE_DATA / 'logs')), judge=dict(
        httpAddr='127.0.0.1:15051', testdata=dict(workRoot=str(JUDGE_DATA / 'testdata')),
        compile=dict(cpuNs=10_000_000_000, memoryBytes=256 << 20, clockNs=20_000_000_000),
        node=dict(enabled=True, id=node_id, controlPlaneURL=control_url,
                  advertiseURL=advertise_url, deploymentManifest=str(ETC/'deployment.json'),
                  controlToken='REPLACE_FROM_PRIVATE_TOKEN_FILE')),
        execution=dict(backend='linux', executorPath=str(EXECUTOR), boxesRoot=str(BOXES_ROOT),
                       probeToolchain=languages[0], parallelism=parallelism, queueSize=queue_size,
                       store=dict(root=str(BLOBS_ROOT), maxBlobBytes=64 << 20, maxTotalBytes=256 << 20,
                                  maxEntries=128, retention='1h')))
    if heartbeat_interval is not None:
        judge['judge']['node']['heartbeatInterval'] = heartbeat_interval
    if log_level is not None:
        judge['logging']['level'] = log_level
    write_json(output/'judge-start.json', start)
    write_json(output/'judge.json', judge, 0o600)
    write_json(output/'plan.json', dict(version=1, release=release, nodeID=node_id, parallelism=parallelism,
        accounts=node_accounts, units=list(UNITS), toolchains={language: toolchains[language] for language in languages},
        directories=[str(STATE)],
        controlURL=control_url, advertiseURL=advertise_url,
        startAutomatically=False, deleteUserData=False, reboot=False))
    files = {'executor': root/'libexec/sandbox',
             'executorConfig': ETC/'executor.conf', 'startConfig': ETC/'judge-start.json',
             'bootstrap': ETC/'judge-start.py'}
    for language in languages:
        files[f'toolchain.{language}.manifest'] = root/'toolchains'/language/'manifest.json'
        files[f'toolchain.{language}.lock'] = root/'toolchains'/language/'packages.lock.json'
    for key, name in zip(('slice','judgeUnit'),UNITS):
        files[key] = Path('/etc/systemd/system')/name
    # Release hashes are filled from the supplied immutable release by the installer.
    write_json(output/'deployment.template.json', dict(version=1,backend='linux',architecture='amd64',
        files={key:dict(path=str(path),sha256='') for key,path in files.items()}))


def render_from_config(config: Path, output: Path, release: str, node_id: str, toolchains: dict[str, str]) -> None:
    # 仅在仓库内生成审核材料时读取环境配置，节点上独立运行的安装、回滚工具不依赖 scripts/。
    scripts = Path(__file__).resolve().parents[3] / 'scripts'
    if not (scripts / 'runtime_config.py').is_file():
        raise ValueError('使用 --config 时请在源码仓库中生成审核材料')
    sys.path.insert(0, str(scripts))
    try:
        from runtime_config import load_config
    finally:
        sys.path.pop(0)

    node = load_config(config).node(node_id)
    render(output, release, node_id, node['controlUrl'], node['advertiseUrl'], toolchains,
           parallelism=node['parallelism'], queue_size=node['queueSize'],
           heartbeat_interval=node['heartbeatInterval'], log_level=node.get('logLevel'))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--release', required=True)
    parser.add_argument('--node-id', required=True)
    parser.add_argument('--config', type=Path, help='从 .env 中按 --node-id 匹配 NATIVE_NODE_<序号>_ID')
    parser.add_argument('--control-url')
    parser.add_argument('--advertise-url')
    parser.add_argument('--toolchain', action='append', required=True, metavar='LANGUAGE=SHA256',
                        help='每门语言一项：语言编号与它的 rootfs 清单（toolchains/<语言>/manifest.json）SHA256；可重复')
    parser.add_argument('--parallelism', type=int, help='同时执行的数量，1 到 256，命令行模式默认 1')
    args = parser.parse_args()
    if args.config is not None:
        if any(value is not None for value in (args.control_url, args.advertise_url, args.parallelism)):
            parser.error('--config 不能与 --control-url、--advertise-url 或 --parallelism 同时使用')
    elif not args.control_url or not args.advertise_url:
        parser.error('请指定 --config，或同时指定 --control-url 和 --advertise-url')
    toolchains = {}
    for item in args.toolchain:
        language, separator, manifest_hash = item.partition('=')
        if not separator or language in toolchains:
            parser.error('--toolchain must be LANGUAGE=SHA256, each language once')
        toolchains[language] = manifest_hash
    try:
        if args.config is not None:
            render_from_config(args.config, args.output, args.release, args.node_id, toolchains)
        else:
            render(args.output, args.release, args.node_id, args.control_url, args.advertise_url, toolchains,
                   parallelism=1 if args.parallelism is None else args.parallelism)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f'已生成节点 {args.node_id} 的审核材料，未修改账号、系统文件或服务。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
