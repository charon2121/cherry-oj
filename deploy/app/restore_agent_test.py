#!/usr/bin/env python3
"""验证恢复演练必须找回原模型连接、原工作步骤和唯一的工具效果。"""

from __future__ import annotations

import unittest
from contextlib import redirect_stdout
from copy import deepcopy
from datetime import datetime
from io import StringIO
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

import restore_agent as agent


class AgentRestoreTest(unittest.TestCase):
    def setUp(self) -> None:
        self.admin = Mock()
        self.stack = Mock()
        self.bot = {"id": str(uuid4()), "avatarFileId": str(uuid4()), "conversationId": str(uuid4())}
        self.profile = {"id": str(uuid4()), "baseUrl": agent.ENDPOINT, "hasApiKey": True, "available": True}
        self.config = {"connections": [self.profile], "defaultConnectionId": self.profile["id"],
                       "enabled": True, "sandboxEnabled": False}
        self.run = str(uuid4())
        self.initial = agent.AgentSnapshot(
            self.bot, self.profile, "stored", [{"id": "message"}],
            {"id": "action", "runId": self.run, "approved": True}, {"id": "memory"}, uuid4(),
            datetime(2026, 1, 1, 0, 4))
        self.detail = {"conversation": {"active": False},
                       "runs": [{"status": "COMPLETED", "id": self.run, "steps": 4,
                                 "inputTokens": 121, "outputTokens": 41}],
                       "messages": [*self.initial.messages, {"runId": self.run, "role": "ASSISTANT",
                                                            "text": "已确认保存了偏好。"}],
                       "actions": [self.initial.action]}
        self.ledger = [f"{uuid4()}\t1\t30\t10", f"{uuid4()}\t1\t30\t10",
                       f"{self.initial.step_id}\t1\t31\t11", f"{self.initial.step_id}\t2\t30\t10"]

    def test_offline_model_cannot_be_attached_to_development_project(self) -> None:
        self.stack.root = Path("/workspace/source")
        with self.assertRaisesRegex(RuntimeError, "临时演练"):
            agent.offline_model(self.stack)

    def test_encrypted_row_without_decryptable_key_is_not_a_recovered_connection(self) -> None:
        self.profile["available"] = False
        self.admin.request.return_value = self.config
        with self.assertRaisesRegex(RuntimeError, "解密"):
            agent.connection(self.admin)

    def test_inflight_usage_must_be_durable_before_backup(self) -> None:
        run = {"id": self.run, "steps": 3, "inputTokens": 91, "outputTokens": 31}
        self.stack.sql.return_value = "\n".join(self.ledger[:3])
        with redirect_stdout(StringIO()):
            agent.verify_usage(self.stack, run, self.initial.step_id, agent.SOURCE_USAGE)
        self.stack.sql.return_value = "\n".join([*self.ledger[:2], f"{self.initial.step_id}\tNULL\tNULL\tNULL"])
        with self.assertRaisesRegex(RuntimeError, "第 3 笔"):
            agent.verify_usage(self.stack, run, self.initial.step_id, agent.SOURCE_USAGE)

    def test_totals_alone_cannot_prove_each_attempt_was_counted_once(self) -> None:
        step = self.initial.step_id
        expected = (*agent.SOURCE_USAGE, (30, 10))
        run = self.detail["runs"][0]
        for last, reason in (([self.ledger[3]], "明细"),
                             ([*self.ledger[2:], self.ledger[3]], "明细"),
                             ([f"{step}\t1\t30\t10", f"{step}\t2\t31\t11"], "第 3 笔"),
                             ([self.ledger[2], f"{step}\t1\t30\t10"], "第 4 笔"),
                             ([self.ledger[2], f"{uuid4()}\t2\t30\t10"], "接管")):
            with self.subTest(last=last), self.assertRaisesRegex(RuntimeError, reason):
                self.stack.sql.return_value = "\n".join([*self.ledger[:2], *last])
                agent.verify_usage(self.stack, run, step, expected)
        self.stack.sql.return_value = "\n".join(self.ledger)
        for field in ("steps", "inputTokens", "outputTokens"):
            with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, "任务汇总"):
                agent.verify_usage(self.stack, {**run, field: run[field] - 1}, step, expected)

    def test_only_original_conversation_approval_and_exactly_one_retry_count(self) -> None:
        self.enterContext(redirect_stdout(StringIO()))
        avatar = self.enterContext(patch("restore_agent.avatar_digest"))
        for fault in ("", "avatar", "task", "history", "reply", "approval", "memory", "step", "early", "extra"):
            with self.subTest(fault=fault):
                detail = deepcopy(self.detail)
                avatar.return_value = "changed" if fault == "avatar" else "stored"
                if fault == "task":
                    detail["runs"][0]["id"] = str(uuid4())
                if fault == "history":
                    detail["messages"].pop(0)
                if fault == "reply":
                    detail["messages"].append(detail["messages"][-1])
                if fault == "approval":
                    detail["actions"][0]["approved"] = False
                count = 2 if fault == "memory" else 1
                self.admin.request.side_effect = [self.config, {"items": [self.bot]}, detail,
                                                  {"items": [self.initial.memory] * count}]
                events = "1\t2026-01-01 00:00:00\n2\t2026-01-01 00:04:00"
                if fault == "early":
                    events = events.replace("00:04:00", "00:03:59.999999")
                if fault == "extra":
                    events += "\n3\t2026-01-01 00:05:00"
                self.stack.sql.side_effect = ["\n".join(self.ledger), "" if fault == "step" else events]
                if fault:
                    with self.assertRaises(RuntimeError):
                        agent.verify_agent(self.stack, self.admin, self.initial)
                else:
                    agent.verify_agent(self.stack, self.admin, self.initial)
                    self.assertIn(str(self.initial.step_id), self.stack.sql.call_args.args[0])
