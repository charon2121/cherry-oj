"""同一字段在协议与投影之间漂移时，生成阶段必须失败。"""

import unittest
from unittest.mock import patch

from generate_contracts import load, state_values, verdict_files
from limit_contracts import limit_files


class GeneratedContractsTest(unittest.TestCase):
    def test_new_required_field_cannot_change_count_without_a_reader(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        manual = web["SetProblemLimitsRequest"]
        manual["properties"]["extra"] = {"type": "string"}
        manual["required"].append("extra")
        with self.assertRaisesRegex(ValueError, "字段变化"):
            limit_files(web, web["CalibrationKind"]["enum"], "test")

    def test_limit_requests_require_explicit_preconditions_and_a_valid_default(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        kinds = web["CalibrationKind"]["enum"]
        manual = web["SetProblemLimitsRequest"]
        measured = web["CalibrateProblemRequest"]["properties"]
        manual["required"].remove("expectedCalibrationId")
        with self.assertRaisesRegex(ValueError, "必填"):
            limit_files(web, kinds, "test")
        manual["required"].append("expectedCalibrationId")
        measured["kind"]["default"] = "DERIVED"
        with self.assertRaisesRegex(ValueError, "默认值"):
            limit_files(web, kinds, "test")

    def test_limit_requests_reject_inconsistent_units_and_nullability(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        kinds = web["CalibrationKind"]["enum"]
        fields = web["SetProblemLimitsRequest"]["properties"]
        fields["clockNs"]["type"] = "integer"
        with self.assertRaisesRegex(ValueError, "clockNs"):
            limit_files(web, kinds, "test")
        fields["clockNs"]["type"] = ["integer", "null"]
        fields["memoryBytes"]["minimum"] += 1
        with self.assertRaisesRegex(ValueError, "memoryBytes"):
            limit_files(web, kinds, "test")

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
