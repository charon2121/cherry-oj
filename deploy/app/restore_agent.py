#!/usr/bin/env python3
"""用离线模型在一次性源栈中中断运行中的步骤，在目标栈验证接管和工具幂等。"""

from __future__ import annotations

import hashlib
import json
import secrets
import shutil
import struct
import time
import urllib.request
import zlib
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

if TYPE_CHECKING:
    from dev import Development
    from dev_examples import Admin

ROOT = Path(__file__).resolve().parents[2]
AGENT = "/api/admin/agent"
FILES = "/api/admin/files"
ENDPOINT = "https://restore.invalid/v1"
SOURCE_USAGE = ((30, 10), (30, 10), (31, 11))


@dataclass(frozen=True)
class AgentSnapshot:
    bot: dict[str, Any]
    connection: dict[str, Any]
    avatar_digest: str
    messages: list[dict[str, Any]]
    action: dict[str, Any]
    memory: dict[str, Any]
    step_id: UUID
    lease_until: datetime

    @property
    def chat(self) -> str:
        return f"{AGENT}/conversations/{UUID(self.bot['conversationId'])}"


def offline_model(stack: Development) -> None:
    # 发布包保持原样。仅在两个一次性容器内编译测试 Bean，不为生产服务添加模型开关。
    if stack.root.name not in ("source", "target") or not stack.root.parent.name.startswith("cherry-restore-"):
        raise RuntimeError("离线模型仅可用于临时演练栈")
    fixture = ROOT / "apps/server/cherry-server/src/test/java/com/cherryoj/server/RestoreModel.java"
    shutil.copyfile(fixture, stack.root / fixture.name)
    launch = """
        jar xf /app.jar BOOT-INF/lib
        javac -proc:none -encoding UTF-8 -cp 'BOOT-INF/lib/*' -d /tmp/fixture /RestoreModel.java
        exec java -XX:ActiveProcessorCount=2 -Xmx512m -Dloader.path=/tmp/fixture/ \
            -Dspring.main.sources=com.cherryoj.server.RestoreModel \
            -cp /app.jar org.springframework.boot.loader.launch.PropertiesLauncher
    """
    overlay = "offline-model.json"
    (stack.root / overlay).write_text(json.dumps({"services": {"server": {
        "volumes": ["./RestoreModel.java:/RestoreModel.java:ro"],
        "entrypoint": ["sh", "-ec", launch],
    }}}))
    stack.compose_files += (overlay,)


def _png() -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", 512, 512, 8, 2, 0, 0, 0)
    rows = (b"\0" + secrets.token_bytes(3) * 512) * 512
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def upload(admin: Admin) -> UUID:
    headers = {**admin.headers, "Content-Type": "image/png", "X-Expected-User-Id": admin.owner,
               "X-CSRF-Token": admin.csrf or admin.request("GET", "/api/auth/csrf")["token"]}
    request = urllib.request.Request(admin.base + FILES + "/avatars", _png(), headers, method="POST")
    with admin.opener.open(request, timeout=30) as response:
        return UUID(json.load(response)["data"]["id"])


def avatar_digest(admin: Admin, file_id: UUID) -> str:
    request = urllib.request.Request(f"{admin.base}{FILES}/{file_id}",
                                     headers={**admin.headers, "X-Expected-User-Id": admin.owner})
    with admin.opener.open(request, timeout=30) as response:
        raw = response.read((2 << 20) + 1)
        if (response.headers.get_content_type() != "image/png" or len(raw) > 2 << 20
                or not raw.startswith(b"\x89PNG\r\n\x1a\n")):
            raise RuntimeError("未能通过私有文件接口读回头像")
    return hashlib.sha256(raw).hexdigest()


def connection(admin: Admin) -> dict[str, Any]:
    config = admin.request("GET", AGENT + "/config")
    if not config["enabled"] or config["sandboxEnabled"] or len(config["connections"]) != 1:
        raise RuntimeError("演练模型连接或隔离状态不符")
    profile = config["connections"][0]
    # available 会以原管理员和服务地址实解密，不能只检查数据库中是否存在密文。
    if (profile["id"] != config["defaultConnectionId"] or profile["baseUrl"] != ENDPOINT
            or not profile["hasApiKey"] or not profile["available"]):
        raise RuntimeError("助手无法解密原管理员的模型连接")
    return profile


def wait_chat(admin: Admin, path: str, *, finished: bool) -> dict[str, Any]:
    # 运行中的模型有四分钟租约；由业务自己的定时器接管，不修改时钟或向队列补发。
    deadline = time.monotonic() + (300 if finished else 45)
    while time.monotonic() < deadline:
        detail = admin.request("GET", path)
        chat = detail["conversation"]
        if not chat["active"] or chat["needsApproval"]:
            return detail
        time.sleep(2 if finished else 0.5)
    raise TimeoutError("等待助手恢复完成超时" if finished else "等待记忆审批超时")


def verify_usage(stack: Development, run: dict[str, Any], step_id: UUID, expected: Sequence[tuple[int, int]]) -> None:
    # 左连接保留未记账的步骤。原步骤被接管后，第一次与第二次用量都必须保留。
    ledger = stack.sql(f"""SELECT s.id, u.attempt_no, u.input_tokens, u.output_tokens
                FROM cherry_server.agent_step s
                LEFT JOIN cherry_server.agent_model_usage u ON u.step_id=s.id
                WHERE s.run_id='{UUID(run["id"])}' AND s.kind='MODEL'
                ORDER BY s.created_at, s.id, u.attempt_no""")
    rows = [line.split("\t") for line in ledger.splitlines()]
    if len(expected) not in (3, 4) or len(rows) != len(expected):
        raise RuntimeError(f"演练应有中断前 3 笔或恢复后 4 笔用量，模型返回 {len(expected)} 笔，明细 {len(rows)} 笔")
    steps = [row[0] for row in rows]
    if len(set(steps[:3])) != 3 or any(step != str(step_id) for step in steps[2:]):
        raise RuntimeError("模型用量未对应原来的三个步骤或被接管的步骤")
    for index, (row, (inputs, outputs)) in enumerate(zip(rows, expected, strict=True), start=1):
        attempt = 2 if index == 4 else 1
        if row[1:] != [str(attempt), str(inputs), str(outputs)]:
            raise RuntimeError(f"第 {index} 笔模型用量应为尝试 {attempt}、输入 {inputs}、输出 {outputs}，明细为 {row[1:]}")
    totals = (len(expected), sum(pair[0] for pair in expected), sum(pair[1] for pair in expected))
    actual = (run["steps"], run["inputTokens"], run["outputTokens"])
    if actual != totals:
        raise RuntimeError(f"模型调用次数、输入和输出用量应为 {totals}，任务汇总为 {actual}")
    print(f"模型用量逐笔核对通过，共 {totals[0]} 次，输入 {totals[1]}、输出 {totals[2]} token", flush=True)


def seed_agent(stack: Development, admin: Admin) -> AgentSnapshot:
    # 仅为本轮生成临时凭据。离线模型在中断前后用摘要核对实际收到的值。
    key = secrets.token_urlsafe(32)
    model = "restore-" + hashlib.sha256(key.encode()).hexdigest()
    admin.request("PUT", AGENT + "/config", {
        "baseUrl": ENDPOINT, "model": model, "apiKey": key, "version": 0,
    })
    profile = connection(admin)
    file_id = upload(admin)
    bot = admin.request("POST", AGENT + "/bots", {
        "name": "恢复演练", "avatar": "BOOK", "avatarFileId": str(file_id), "connectionId": profile["id"],
        "instructions": "记住示例偏好", "tools": ["memory_save"], "memoryEnabled": True,
        "autonomy": "COPILOT", "maxSteps": 8, "tokenBudget": 100000,
    })
    if bot["avatarFileId"] != str(file_id) or bot["connectionId"] != profile["id"]:
        raise RuntimeError("演练 Bot 未绑定头像或模型")
    path = f"{AGENT}/conversations/{UUID(bot['conversationId'])}"
    message = admin.request("POST", path + "/messages", {
        "clientMessageId": str(uuid4()), "text": "请记住，讲解时先给出示例。",
    }, expected=202)
    run = UUID(message["runId"])
    pending = wait_chat(admin, path, finished=False)
    if not pending["conversation"]["needsApproval"] or len(pending["actions"]) != 1:
        raise RuntimeError("未收到演练记忆审批")
    action = pending["actions"][0]
    if action["runId"] != str(run) or action["tool"] != "memory_save" or action["status"] != "PENDING":
        raise RuntimeError("审批目标不是本次演练的记忆写入")
    admin.request("POST", f"{path}/actions/{UUID(action['id'])}/decision",
                  {"digest": action["digest"], "approve": True}, expected=204)
    stack.compose("exec", "-T", "server", "timeout", "40", "sh", "-ec",
                  "until test -f /tmp/restore-model-inflight; do sleep 1; done")
    step, lease_until = stack.sql(f"""SELECT id, lease_until FROM cherry_server.agent_step
                WHERE run_id='{run}' AND kind='MODEL' AND status='RUNNING'
                  AND attempt_no=1 AND lease_until>UTC_TIMESTAMP(6)""").split("\t")
    detail = admin.request("GET", path)
    memories = admin.request("GET", f"{AGENT}/bots/{UUID(bot['id'])}/memories")["items"]
    if (len(memories) != 1 or memories[0]["text"] != "先给出示例"
            or len(detail["messages"]) != 2 or detail["messages"][0] != message
            or len(detail["actions"]) != 1 or detail["actions"][0]["status"] != "SUCCEEDED"
            or detail["actions"][0]["id"] != action["id"] or not detail["actions"][0]["approved"]
            or len(detail["runs"]) != 1 or detail["runs"][0]["id"] != str(run)
            or detail["runs"][0]["status"] != "RUNNING"):
        raise RuntimeError("演练源栈未进入记忆已保存、模型仍在执行的状态")
    verify_usage(stack, detail["runs"][0], UUID(step), SOURCE_USAGE)
    return AgentSnapshot(bot, profile, avatar_digest(admin, file_id), detail["messages"],
                         detail["actions"][0], memories[0], UUID(step), datetime.fromisoformat(lease_until))


def verify_agent(stack: Development, admin: Admin, initial: AgentSnapshot) -> None:
    if connection(admin) != initial.connection or admin.request("GET", AGENT + "/bots")["items"] != [initial.bot]:
        raise RuntimeError("助手模型连接或 Bot 配置未完整恢复")
    if avatar_digest(admin, UUID(initial.bot["avatarFileId"])) != initial.avatar_digest:
        raise RuntimeError("恢复后的头像与原文件不符")
    print("原模型连接解密和 Bot 私有头像读回通过，等待原模型步骤租约到期接管", flush=True)
    detail = wait_chat(admin, initial.chat, finished=True)
    messages = detail["messages"]
    runs = detail["runs"]
    run_id = initial.action["runId"]
    if (len(runs) != 1 or runs[0]["id"] != run_id or runs[0]["status"] != "COMPLETED"
            or messages[:-1] != initial.messages or messages[-1]["runId"] != run_id
            or messages[-1]["role"] != "ASSISTANT" or messages[-1]["text"] != "已确认保存了偏好。"):
        raise RuntimeError("原助手工作未恢复完成，或历史消息、最终答复不符")
    memories = admin.request("GET", f"{AGENT}/bots/{UUID(initial.bot['id'])}/memories")["items"]
    if detail["actions"] != [initial.action] or memories != [initial.memory]:
        raise RuntimeError("原审批记录或记忆发生变化，工具可能被重复执行")
    verify_usage(stack, runs[0], initial.step_id, (*SOURCE_USAGE, (30, 10)))
    # 从两次通知核对原步骤。即使最终只回复了一次，也不能提前接管未过期的租约。
    attempts = stack.sql(f"""SELECT e.attempt_no, e.available_at FROM cherry_server.agent_step s
                JOIN cherry_server.task_outbox e ON e.task_id=UUID_TO_BIN(s.id) AND e.kind='AGENT'
                WHERE s.id='{initial.step_id}' AND s.run_id='{UUID(run_id)}' AND s.kind='MODEL'
                  AND s.status='SUCCEEDED' AND s.attempt_no=2 AND e.settled_at IS NOT NULL
                ORDER BY e.attempt_no""")
    rows = [row.split("\t") for row in attempts.splitlines()]
    if [row[0] for row in rows] != ["1", "2"]:
        raise RuntimeError("助手未在原模型步骤的第二次尝试完成并结清两次事件")
    if datetime.fromisoformat(rows[1][1]) < initial.lease_until:
        raise RuntimeError("助手在原模型步骤租约到期前提前接管")
    print("原会话及审批记录已恢复，租约到期后原步骤第 2 次尝试完成，记忆仅写入 1 次", flush=True)
