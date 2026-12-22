"""提交、自测与 CORE 快照必须接受同一套原始源码和前缀。"""

import unittest

from execution_contracts import check_package_limits, execution_limits, problem_text_limits
from generate_contracts import load


class ExecutionContractsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.web = load("web-api.openapi.json")["components"]["schemas"]
        self.events = load("judge-events.schema.json")["definitions"]
        self.trial = load("custom-run-internal.schema.json")
        self.snapshot = load("problem-judge-snapshot.schema.json")["properties"]
        self.calibration = load("calibration.schema.json")["definitions"]["CalibrationRequest"]["properties"]

    def test_byte_limits_must_agree_across_hops(self) -> None:
        for field, key in (
            (self.web["CreateSubmissionRequest"]["properties"]["source"], "x-max-utf8-bytes"),
            (self.web["CustomRunRequest"]["properties"]["source"], "maxLength"),
            (self.events["SafeJudgeResult"]["properties"]["message"], "maxLength"),
            (self.trial["properties"]["source"], "maxLength"),
            (self.trial["properties"]["inputText"], "maxLength"),
            (self.trial["definitions"]["Response"]["properties"]["compileDiagnostic"], "maxLength"),
            (self.snapshot["solutionPrefix"], "x-max-utf8-bytes"),
        ):
            with self.subTest(field=field, key=key):
                field[key] += 1
                with self.assertRaisesRegex(ValueError, "容量不一致"):
                    execution_limits(self.web, self.trial, self.snapshot, self.calibration, self.events)
                field[key] -= 1

    def test_assembled_solution_must_fit_both_the_prefix_and_the_answer(self) -> None:
        solution = self.calibration["referenceSolutionSource"]
        solution["maxLength"] -= 1
        solution["x-max-utf8-bytes"] -= 1
        with self.assertRaisesRegex(ValueError, "solutionSource"):
            execution_limits(self.web, self.trial, self.snapshot, self.calibration, self.events)

    def test_package_must_preserve_execution_and_text_limits(self) -> None:
        package = load("problem-package.schema.json")
        defs = package["$defs"]
        core = package["else"]["properties"]["problem"]["properties"]["languages"]["items"]["properties"]
        limits = execution_limits(self.web, self.trial, self.snapshot, self.calibration, self.events)
        text = problem_text_limits(load("web-api.openapi.json"))
        for field, key in (
            (core["referenceSource"], "x-max-utf8-bytes"),
            (defs["ProblemSource"], "maxLength"),
            (defs["AuthoringLanguage"]["properties"]["solutionPrefix"], "x-max-utf8-bytes"),
            (defs["Problem"]["properties"]["title"], "maxLength"),
            (defs["SampleText"], "maxLength"),
            (defs["Markdown"], "x-max-utf8-bytes"),
            (defs["Language"]["properties"]["starterCode"], "maxLength"),
        ):
            with self.subTest(field=field, key=key):
                field[key] += 1
                with self.assertRaisesRegex(ValueError, "容量不一致"):
                    check_package_limits(package, limits, text)
                field[key] -= 1
        defs["Language"]["properties"]["judgeTemplate"]["anyOf"][0]["$ref"] = "#/$defs/ToolSource"
        with self.assertRaisesRegex(ValueError, "judgeTemplate"):
            check_package_limits(package, limits, text)

    def test_problem_text_limits_agree_across_search_and_edit_endpoints(self) -> None:
        doc = load("web-api.openapi.json")
        query, = (p["schema"] for p in doc["paths"]["/api/submissions"]["get"]["parameters"] if p.get("name") == "q")
        for field in (query, doc["components"]["parameters"]["Cursor"]["schema"],
                      doc["components"]["schemas"]["CreateProblemRequest"]["properties"]["title"]):
            with self.subTest(field=field):
                field["maxLength"] += 1
                with self.assertRaisesRegex(ValueError, "容量不一致"):
                    problem_text_limits(doc)
                field["maxLength"] -= 1


if __name__ == "__main__":
    unittest.main()
