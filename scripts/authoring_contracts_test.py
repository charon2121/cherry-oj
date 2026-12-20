"""检查现行执行器文件额度，以及构建各阶段约束不一致时生成器能否拦截。"""

import json
import unittest
from pathlib import Path

from authoring_contracts import authoring_limits

SCHEMA = Path(__file__).resolve().parents[1] / "contracts" / "problem-authoring.schema.json"


class AuthoringContractsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.defs = json.loads(SCHEMA.read_text(encoding="utf-8"))["$defs"]

    def test_existing_file_limits(self) -> None:
        limits = authoring_limits(self.defs)
        self.assertEqual(limits["JobBytes"], 8 << 20)
        self.assertEqual(limits["ResultBytes"], 64 << 10)
        self.assertEqual(limits["ReportBytes"], 1 << 20)
        self.assertEqual(limits["ArchiveBytes"], 9 << 20)

    def test_language_and_answer_limits_must_match_the_frozen_inputs(self) -> None:
        for field, key in (
            (self.defs["RunnerResult"]["properties"]["languages"], "maxItems"),
            (self.defs["AnswerCases"], "maxItems"),
            (self.defs["RunnerCase"]["properties"]["sampleInput"], "maxLength"),
        ):
            field[key] += 1
            with self.assertRaisesRegex(ValueError, "容量不一致"):
                authoring_limits(self.defs)
            field[key] -= 1

    def test_description_only_limit_changes_must_be_reviewed(self) -> None:
        self.defs["RunnerResult"]["description"] = "report.txt 上限 2 MiB"
        with self.assertRaisesRegex(ValueError, "请核对出题文件容量"):
            authoring_limits(self.defs)


if __name__ == "__main__":
    unittest.main()
