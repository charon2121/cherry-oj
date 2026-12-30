#!/usr/bin/env python3
"""联合恢复演练中核对管理员验证程序和换数据前的历史报告。"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

if TYPE_CHECKING:
    from dev import Development
    from dev_examples import Admin


@dataclass(frozen=True)
class Verification:
    run_id: UUID
    program: dict[str, Any]
    report: dict[str, Any]


def _path(problem: UUID) -> str:
    return f"/api/admin/problems/{problem}/test-data/verification"


def _read(admin: Admin, problem: UUID, run_id: UUID) -> Verification:
    path = _path(problem)
    overview = admin.request("GET", path)
    report = admin.request("GET", f"{path}/runs/{run_id}")
    if overview["enabled"] is not False:
        raise RuntimeError("开发演练环境不能开启隔离验证")
    if len(overview["programs"]) != 1 or overview["runs"] != [report["run"]]:
        raise RuntimeError("验证程序或报告列表与详情不一致")
    return Verification(run_id, overview["programs"][0], report)


def seed_verification(stack: Development, admin: Admin, problem: UUID, digest: str, source: str) -> Verification:
    if stack.root.name != "source" or not stack.root.parent.name.startswith("cherry-restore-"):
        raise RuntimeError("只允许在临时演练源栈准备验证报告")
    saved = admin.request("PUT", _path(problem) + "/programs/ORACLE", {"version": 0, "source": source})
    if saved["kind"] != "ORACLE" or saved["version"] != 1 or saved["source"] != source:
        raise RuntimeError("验证程序保存结果与原文或版本不符")

    # 开发节点不提供隔离执行。只在一次性源库放入已结束的历史样本，保留未执行原因，不计为通过。
    run_id = uuid4()
    reason = "恢复演练样本，未启用受信隔离执行器。"
    counts = {"total": 1, "executed": 0, "passed": 0, "unconfirmed": 0, "skipped": 1}
    binding = {"kind": "ORACLE", "version": 1, "target": "CURRENT", "candidateJobId": None,
               "testDataDigest": digest, "total": 1, "bot": False}
    frozen = {"binding": binding, "source": source, "names": ["1"], "examples": []}
    points = [{"name": "1", "verdict": "SKIPPED", "reason": reason, "expected": None,
               "actual": None, "truncated": False}]
    result = {"counts": counts, "reason": reason, "points": points}
    # 只插入 UUID 和十六进制，避免 SQL 客户端改写源码中的转义字符。
    stack.sql(f"""
        INSERT INTO cherry_server.problem_authoring_job
            (id, problem_id, request_digest, snapshot_digest, row_version, kind, status, stage,
             attempt, input_json, result_json, created_at, updated_at)
        SELECT UUID_TO_BIN('{run_id}'), id, SHA2('{run_id}', 256), SHA2('{run_id}:snapshot', 256),
               row_version, 'VERIFY', 'FAILED', 'VALIDATOR', 1,
               CONVERT(0x{json.dumps(frozen).encode().hex()} USING utf8mb4),
               CONVERT(0x{json.dumps(result).encode().hex()} USING utf8mb4), UTC_TIMESTAMP(6), UTC_TIMESTAMP(6)
        FROM cherry_server.problem WHERE id=UUID_TO_BIN('{problem}') AND slug='a-plus-b'
    """)
    initial = _read(admin, problem, run_id)
    run = initial.report["run"]
    expected = {key: binding[key] for key in ("kind", "version", "target", "candidateJobId", "testDataDigest")}
    expected.update(id=str(run_id), status="FAILED", stale=False, counts=counts, reason=reason)
    if (initial.program != saved or initial.report["source"] != source or initial.report["points"] != points
            or any(run[key] != value for key, value in expected.items())):
        raise RuntimeError("源栈读取的验证程序、原数据指纹或逐组报告不符")
    return initial


def verify_verification(admin: Admin, problem: UUID, initial: Verification) -> None:
    restored = _read(admin, problem, initial.run_id)
    # 备份前题目换了数据，旧报告应仍可查，且不能被视为当前数据的验证结果。
    expected = initial.report | {"run": initial.report["run"] | {"stale": True}}
    if restored.program != initial.program or restored.report != expected:
        raise RuntimeError("恢复后验证程序、历史报告或过期状态不符")
    print("管理员验证程序、历史报告样本与过期状态核对通过（开发节点未执行验证程序）", flush=True)
