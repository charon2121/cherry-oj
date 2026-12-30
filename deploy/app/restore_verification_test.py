#!/usr/bin/env python3
"""验证联合恢复演练不会把缺失、错误或过期的报告当成当前结果。"""

from __future__ import annotations

import json
import re
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

from restore_verification import seed_verification, verify_verification


class RestoreVerificationTest(unittest.TestCase):
    def setUp(self) -> None:
        self.stack = Mock(root=Path("/tmp/cherry-restore-test/source"))
        self.admin = Mock()
        self.problem = uuid4()
        self.run_id = uuid4()
        self.source = r"""int main(){ /* '中文' "\n" */ }"""
        self.digest = "8" * 64
        self.program = {"kind": "ORACLE", "version": 1, "source": self.source}

    def test_unrelated_stack_rejected_before_writes(self) -> None:
        self.stack.root = Path("/workspace/source")
        with self.assertRaisesRegex(RuntimeError, "临时演练源栈"):
            seed_verification(self.stack, self.admin, self.problem, self.digest, self.source)
        self.admin.request.assert_not_called()
        self.stack.sql.assert_not_called()

    def test_restored_program_and_details_match_but_old_report_must_be_stale(self) -> None:
        def insert(statement: str) -> None:
            self.assertNotIn(self.source, statement)
            frozen, result = [json.loads(bytes.fromhex(h)) for h in re.findall("0x([a-f0-9]+)", statement)]
            self.assertEqual(frozen["source"], self.source)
            self.assertEqual(result["counts"]["executed"], 0)
            run = {"id": str(self.run_id), "status": "FAILED", "testDataDigest": self.digest, "kind": "ORACLE",
                   "version": 1, "target": "CURRENT", "candidateJobId": None, "stale": False,
                   "counts": result["counts"], "reason": result["reason"]}
            self.admin.request.side_effect = [
                {"programs": [self.program], "runs": [run], "enabled": False},
                {"run": run, "source": frozen["source"], "points": result["points"]},
            ]

        self.stack.sql.side_effect = insert
        self.admin.request.return_value = self.program
        with patch("restore_verification.uuid4", return_value=self.run_id):
            initial = seed_verification(self.stack, self.admin, self.problem, self.digest, self.source)
        for fault in ("", "source", "stale", "points", "history", "digest"):
            with self.subTest(fault=fault):
                report = deepcopy(initial.report)
                report["run"]["stale"] = fault != "stale"
                if fault == "points":
                    report["points"].clear()
                if fault == "digest":
                    report["run"]["testDataDigest"] = "1" * 64
                history = [] if fault == "history" else [report["run"]]
                program = self.program | {"source": ""} if fault == "source" else self.program
                self.admin.request.side_effect = [
                    {"programs": [program], "runs": history, "enabled": False}, report,
                ]
                if fault:
                    with self.assertRaisesRegex(RuntimeError, "不符|不一致"):
                        verify_verification(self.admin, self.problem, initial)
                else:
                    with patch("builtins.print"):
                        verify_verification(self.admin, self.problem, initial)
                    self.admin.request.assert_called_with(
                        "GET", f"/api/admin/problems/{self.problem}/test-data/verification/runs/{self.run_id}")
