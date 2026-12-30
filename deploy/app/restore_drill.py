#!/usr/bin/env python3
"""在两个一次性开发栈之间恢复业务库、文件和密钥，核对判题与在途助手任务。"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID, uuid4

from artifacts import PORTS, builder_arch, digest, unpack
from host import Host, Mysql
from restore_agent import AgentSnapshot, offline_model, seed_agent, verify_agent
from restore_verification import Verification, seed_verification, verify_verification
from restore_volumes import PrivateVolumes, backup_private_volumes, restore_private_volumes

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from dev import Development, settings, snapshot
from dev_build import JUDGE_COMPOSE, MONOLITH_COMPOSE
from dev_examples import PROBLEMS, Admin, admin_session, create_examples

SOURCE = '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}'
PENDING = """SELECT
    EXISTS(SELECT 1 FROM cherry_server.submission WHERE status <> 'DONE')
 OR EXISTS(SELECT 1 FROM cherry_server.judge_task WHERE status <> 'DONE')
 OR EXISTS(SELECT 1 FROM cherry_server.problem_authoring_job WHERE status IN ('QUEUED','RUNNING'))
 OR EXISTS(SELECT 1 FROM cherry_server.language_calibration WHERE status='RUNNING')"""


def require(condition: bool, reason: str) -> None:
    if not condition:
        raise RuntimeError(reason)


@dataclass(frozen=True)
class Example:
    problem: UUID
    submission: UUID
    original: str
    current: str
    calibration: str
    initial_files: list[str]
    verification: Verification
    agent: AgentSnapshot


@dataclass(frozen=True)
class Backup:
    history: dict[str, str]
    rows: str
    sql: str
    assets: str
    files: list[str]
    private: PrivateVolumes


def local_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def image_arch(stack: Development) -> str:
    return json.loads((stack.home / "monolith/toolchains/cpp/manifest.json").read_text())["arch"]


@contextmanager
def isolated(root: Path, image: str, archive: Path | None = None, expected: str | None = None) -> Iterator[Development]:
    # 不接受项目名、卷名或数据库地址。临时目录不继承调用工作区的配置。
    home = root / ".local/dev"
    home.mkdir(parents=True)
    (root / "scripts").mkdir()
    for name in (JUDGE_COMPOSE, MONOLITH_COMPOSE, "scripts/dev-nginx.conf"):
        shutil.copyfile(ROOT / name, root / name)
    release = None
    if archive is not None or expected is not None:
        if not archive or not expected:
            raise ValueError("恢复必须同时提供发布包和摘要")
        release = root / "release"
        manifest = unpack(archive, expected, release)
        print(f"{root.name} 使用 {manifest.release}，源码 {manifest.source_sha}", flush=True)
    config = settings(local_port(), image)
    stack = Development(config, root=root)
    project = config["COMPOSE_PROJECT_NAME"]
    for command in (["ps", "-aq", "--filter", f"label=com.docker.compose.project={project}"],
                    ["volume", "ls", "-q", "--filter", f"name=^{project}_"],
                    ["network", "ls", "-q", "--filter", f"name=^{project}_"]):
        require(not subprocess.check_output(["docker", *command], env=stack.env, timeout=15),
                "演练项目已有容器、数据卷或网络，停止操作")
    snapshot(stack, release)
    if release:
        require(builder_arch(release) == image_arch(stack), "发布包和判题镜像架构不一致")
    try:
        stack.prepare_storage()
        require(stack.sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='cherry_server'") == "0",
                "演练数据库非空，拒绝写入")
        yield stack
    finally:
        stack.compose("down", "--volumes")


def database(stack: Development) -> Host:
    container = stack.compose("ps", "-q", "mysql", capture=True).strip()
    # 临时凭据只在本次 MySQL 容器的内存文件系统内生成，随容器销毁。
    stack.compose("exec", "-T", "mysql", "sh", "-ec",
                  r"""umask 077; printf '[client]\nuser=root\npassword=%s\n' "$MYSQL_ROOT_PASSWORD" >/dev/shm/drill.cnf""")
    broker = stack.compose("ps", "-q", "rabbit", capture=True).strip()
    return Host(Mysql(container, "/dev/shm/drill.cnf", stack.database, broker), PORTS, stack.root)


def logical_data(host: Host) -> str:
    # 只比较静止的合成数据。忽略建表语句、注释时间和插入顺序等物理差异。
    rows = subprocess.check_output(host.mysql.client("mysqldump") + [
        "--no-create-info", "--compact", "--skip-extended-insert", "--order-by-primary", "--hex-blob",
        "--no-tablespaces", "--databases", host.mysql.database,
    ], timeout=60)
    require(b"INSERT INTO" in rows, "未读取到演练数据")
    return hashlib.sha256(rows).hexdigest()


def files(stack: Development, *, versions: int, retained: list[str] | None = None) -> list[str]:
    result = stack.compose("run", "--rm", "--no-deps", "-T", "--entrypoint", "sh", "server", "-ec",
                           "cd /assets && find .store/published -type f -exec sha256sum {} +", capture=True)
    entries = sorted(result.splitlines())
    if retained is not None:
        require(set(retained).issubset(entries), "换数据后原测试文件丢失或内容已变化")
    paths = {Path(row.split(maxsplit=1)[1]) for row in entries}
    manifests = {path.parent for path in paths if path.name == "testdata.json"}
    require(len(manifests) == versions, f"应有 {versions} 份测试数据清单，实际 {len(manifests)} 份")
    inputs = {path.with_suffix("") for path in paths if path.suffix == ".in"}
    outputs = {path.with_suffix("") for path in paths if path.suffix == ".out"}
    require(inputs == outputs and {path.parent for path in inputs} == manifests, "测试数据缺少配对文件或清单")
    return entries


def asset_command(stack: Development, *, restore: bool) -> list[str]:
    mount = "type=volume,src=" + stack.config["COMPOSE_PROJECT_NAME"] + "_target-assets,dst=/assets"
    return ["docker", "run", "--rm", "-i", "--network=none", "--mount", mount if restore else mount + ",readonly",
            "redis:7-alpine", "sh", "-ec", "cd /assets && " + (
                "test ! -e .store && tar -xzf -" if restore else "tar -czf - .store")]


def pending(step: UUID | None) -> str:
    if step is None:
        return PENDING + """
 OR EXISTS(SELECT 1 FROM cherry_server.task_outbox WHERE settled_at IS NULL)
 OR EXISTS(SELECT 1 FROM cherry_server.agent_run WHERE status IN ('READY','RUNNING','WAITING'))"""
    # 只保留刚刚进入离线模型的那一步。其余任务和事件仍须排空，少了原事件也必须中止。
    return PENDING + f"""
 OR (SELECT COUNT(*) FROM cherry_server.task_outbox WHERE settled_at IS NULL) <> 1
 OR NOT EXISTS(SELECT 1 FROM cherry_server.task_outbox WHERE settled_at IS NULL
               AND kind='AGENT' AND task_id=UUID_TO_BIN('{step}') AND attempt_no=1 AND published_at IS NOT NULL)
 OR (SELECT COUNT(*) FROM cherry_server.agent_run WHERE status IN ('READY','RUNNING','WAITING')) <> 1
 OR NOT EXISTS(SELECT 1 FROM cherry_server.agent_step s JOIN cherry_server.agent_run r ON s.run_id=r.id
               WHERE s.id='{step}' AND s.kind='MODEL' AND s.attempt_no=1 AND s.status='RUNNING'
                 AND s.lease_until>UTC_TIMESTAMP(6) AND r.status='RUNNING')"""


def backup(stack: Development, initial_files: list[str], step: UUID) -> Backup:
    require(stack.root.name == "source" and stack.root.parent.name.startswith("cherry-restore-"),
            "只能中断临时演练源栈")
    stack.compose("stop", "web")
    expected = pending(step)
    for _ in range(30):
        if stack.sql(expected) == "0":
            break
        time.sleep(1)
    else:
        raise RuntimeError("待备份的任务或事件与预期的单个助手步骤不符")
    stack.compose("stop", "judge")
    stack.compose("kill", "-s", "SIGKILL", "server")
    require(stack.sql(expected) == "0", "停机时助手任务或事件已变化")
    print("源栈已在记忆写入后的模型调用中断，只有原助手步骤待接管", flush=True)
    private = backup_private_volumes(stack)
    snapshot = files(stack, versions=3, retained=initial_files)
    host = database(stack)
    history = host.history()
    sql = host.backup()
    archive = stack.root / "assets.tar.gz"
    with archive.open("xb") as target:
        subprocess.run(asset_command(stack, restore=False), env=stack.env, stdout=target,
                       stdin=subprocess.DEVNULL, check=True, timeout=60)
    return Backup(history, logical_data(host), sql, digest(archive), snapshot, private)


def restore(stack: Development, directory: Path, point: Backup) -> None:
    archive, sql = directory / "assets.tar.gz", directory / "databases.sql.gz"
    require(digest(sql) == point.sql and digest(archive) == point.assets, "恢复点摘要不符，拒绝导入")
    restore_private_volumes(stack, directory, point.private)
    host = database(stack)
    client = host.mysql.client()
    client.insert(2, "-i")
    # 此处只接受本进程刚生成的小型夹具，不接受外部 SQL 和数据归档。
    with gzip.open(sql, "rb") as source:
        subprocess.run(client + ["--binary-mode"], input=source.read(), check=True, timeout=90,
                       stderr=subprocess.PIPE)
    with archive.open("rb") as source:
        subprocess.run(asset_command(stack, restore=True), env=stack.env, stdin=source, check=True, timeout=60)
    require(host.history() == point.history, "恢复后 Flyway 历史不一致")
    require(logical_data(host) == point.rows, "恢复后业务数据不一致")
    require(files(stack, versions=3) == point.files, "恢复后测试数据文件不一致")
    print(f"单体库迁移历史、全部业务记录和 {len(point.files)} 个测试数据文件核对通过", flush=True)


def accepted(admin: Admin, problem: UUID) -> UUID:
    item = admin.request("POST", "/api/submissions", {"problemId": str(problem), "languageId": "cpp",
                         "source": SOURCE}, expected=201, headers={"Idempotency-Key": str(uuid4())})
    submission = UUID(item["id"])
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        result = admin.request("GET", f"/api/submissions/{submission}")
        if result["status"] == "DONE":
            require(result["verdict"] == "AC", "演练提交未通过")
            return submission
        time.sleep(1)
    raise TimeoutError("等待演练提交判题超时")


def evidence(stack: Development, submission: UUID, expected: str) -> None:
    frozen = stack.sql(f"""SELECT payload->>'$.testDataDigest' FROM cherry_server.judge_input
                            WHERE submission_id='{submission}'""")
    actual = stack.sql(f"""SELECT a.test_data_digest FROM cherry_server.judge_attempt a
                            JOIN cherry_server.judge_task t ON t.id=a.task_id
                            WHERE t.submission_id='{submission}' AND a.status='COMPLETED'""")
    require(frozen == actual == expected, "提交冻结指纹、判题实际指纹和预期不一致")


def seed(stack: Development, password: str) -> Example:
    origin = stack.config["DEV_ORIGIN"]
    create_examples(origin, password, publish=True)
    with admin_session(origin, password) as admin:
        problem = UUID(admin.request("GET", "/api/problems/a-plus-b")["problemId"])
        path = f"{PROBLEMS}/{problem}"
        original = admin.request("GET", path)["testData"]["digest"]
        submission = accepted(admin, problem)
        evidence(stack, submission, original)
        verification = seed_verification(stack, admin, problem, original, SOURCE)
        initial_files = files(stack, versions=2)
        base = admin.request("GET", path + "/limits")["languages"][0]["calibrationId"]
        updated = admin.request("PATCH", path + "/test-data", {
            "baseDigest": original, "testcases": [{"name": "1", "input": "120 -9\n", "output": "111\n"}],
        }, headers={"X-Test-Data-Base": original, "X-Reuse-Limits": base})
        limit = admin.request("GET", path + "/limits")["languages"][0]["calibrationId"]
        require(original != updated["digest"] and base != limit, "换数据未切换限制组")
        agent = seed_agent(stack, admin)
        return Example(problem, submission, original, updated["digest"], limit, initial_files, verification, agent)


def verify(stack: Development, password: str, example: Example) -> None:
    origin = stack.config["DEV_ORIGIN"]
    with admin_session(origin, password) as admin:
        path = f"{PROBLEMS}/{example.problem}"
        require(admin.request("GET", path)["testData"]["digest"] == example.current, "题目当前指纹不一致")
        limit = admin.request("GET", path + "/limits")["languages"][0]
        require(limit["calibrationId"] == example.calibration, "生效限制不一致")
        require(admin.request("GET", path + "/publish-check")["ready"] is True, "恢复后公开检查未通过")
        old = f"/api/submissions/{example.submission}"
        require(admin.request("GET", old)["verdict"] == "AC" and
                admin.request("GET", old + "/source")["source"] == SOURCE, "原提交或代码未恢复")
        evidence(stack, example.submission, example.original)
        fresh = accepted(admin, example.problem)
        require(fresh != example.submission, "恢复后未生成新的提交")
        evidence(stack, fresh, example.current)
        print(f"原提交 AC {example.original}，恢复后新提交 AC {example.current}", flush=True)
        verify_verification(admin, example.problem, example.verification)
        verify_agent(stack, admin, example.agent)
        require(stack.sql(pending(None)) == "0", "目标栈仍有未结清的任务或事件")


def drill(archive: Path, expected: str, image: str) -> None:
    with tempfile.TemporaryDirectory(prefix="cherry-restore-") as temp:
        root = Path(temp)
        with isolated(root / "source", image, archive, expected) as source:
            source.bootstrap()
            offline_model(source)
            source.start()
            password = (source.home / "admin-password").read_text().strip()
            example = seed(source, password)
            point = backup(source, example.initial_files, example.agent.step_id)
        # 源容器和卷已销毁，目标没有旧消息队列、会话缓存或内存中的模型状态。
        with isolated(root / "target", image, archive, expected) as target:
            restore(target, source.root, point)
            (target.home / "admin-password").write_text(password + "\n")
            offline_model(target)
            target.start()
            verify(target, password, example)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--package", type=Path, required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--judge-image", required=True, help="本次源码构建的可信开发判题镜像")
    args = parser.parse_args()
    os.umask(0o077)
    subprocess.run(["docker", "image", "inspect", "--", args.judge_image], stdout=subprocess.DEVNULL,
                   timeout=15, check=True)
    drill(args.package, args.sha256, args.judge_image)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"恢复演练失败，{error}")
