"""同一字段在协议与投影之间漂移时，生成阶段必须失败。"""

import unittest
from unittest.mock import patch

from generate_contracts import load, state_values, verdict_files


class GeneratedContractsTest(unittest.TestCase):
    def test_state_drift_is_not_silently_normalized(self) -> None:
        for name, change in (
            ("CalibrationStatus", ["VALIDATING", "VALID", "FAILED", "SUPERSEDED"]),
            ("CalibrationKind", ["BASE"]),
        ):
            with self.subTest(name=name):
                schema = load("calibration.schema.json")
                schema["definitions"][name]["enum"] = change
                with patch("generate_contracts.load", side_effect=lambda key: (
                        schema if key == "calibration.schema.json" else load(key))):
                    with self.assertRaisesRegex(ValueError, name):
                        state_values()

    def test_missing_verdict_rank_is_rejected(self) -> None:
        doc = load("verdict.json")
        doc["x-worst-first"].remove("RAN")
        with patch("generate_contracts.load", return_value=doc):
            with self.assertRaisesRegex(ValueError, "严重度"):
                verdict_files()

    def test_error_code_remains_open_but_checked(self) -> None:
        states, pattern = state_values()
        self.assertIn("RUNNING", states["CalibrationStatus"])
        self.assertIn("DRAFT", states["CalibrationStatus"])
        self.assertRegex("FUTURE_ERROR", pattern)
        self.assertNotRegex("a b", pattern)
        self.assertNotRegex("X" * 65, pattern)
