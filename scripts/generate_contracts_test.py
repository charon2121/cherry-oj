"""同一字段在协议与投影之间漂移时，生成阶段必须失败。"""

import unittest
from unittest.mock import patch

from generate_contracts import ROOT, load, state_files, state_values, verdict_files
from limit_contracts import limit_files
from problem_contracts import problem_files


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

    def test_benchmark_clock_must_be_explicit_even_if_nullable(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        web["CalibrateProblemRequest"]["required"].remove("clockNs")
        with self.assertRaisesRegex(ValueError, "必填"):
            limit_files(web, web["CalibrationKind"]["enum"], "test")

    def test_gateway_patterns_and_sort_default_follow_the_schema(self) -> None:
        doc = load("web-api.openapi.json")
        statuses = doc["components"]["schemas"]["UserStatus"]["enum"]
        statuses.append("NEW_STATUS")
        sort = doc["components"]["schemas"]["ProblemSort"]
        sort["enum"].append("NEW_SORT")
        sort["default"] = "NEW_SORT"
        with patch("generate_contracts.load", side_effect=lambda key: (
                doc if key == "web-api.openapi.json" else load(key))):
            files = state_files()
            states, = (value for name, value in files.items() if name.endswith("/States.java"))
            self.assertIn('PATTERN = "^(' + "|".join(sort["enum"]) + ')$"', states)
            self.assertIn('DEFAULT = "NEW_SORT"', states)
            self.assertIn('USER_STATUS_PATTERN = "^(' + "|".join(statuses) + ')$"', states)
            sort["default"] = "INVALID"
            with self.assertRaisesRegex(ValueError, "ProblemSort"):
                state_files()

    def test_problem_writes_share_version_and_keep_required_fields(self) -> None:
        for name, key in (("UpdateProblemRequest", "hintMarkdown"), ("ProblemLanguageInput", "judgeTemplate"),
                          ("AdminProblemSample", "explanationMarkdown"), ("RowVersionRequest", "rowVersion")):
            with self.subTest(schema=name):
                web = load("web-api.openapi.json")["components"]["schemas"]
                web[name]["required"].remove(key)
                with self.assertRaises(ValueError):
                    problem_files(web, "test")
        web = load("web-api.openapi.json")["components"]["schemas"]
        web["ReplaceProblemLanguagesRequest"]["properties"]["rowVersion"]["minimum"] = 1
        with self.assertRaisesRegex(ValueError, "rowVersion"):
            problem_files(web, "test")

    def test_problem_validation_tracks_nested_web_limits_in_problem_module(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        web["ProblemSample"]["properties"]["ordinal"]["maximum"] = 77
        web["ProblemTag"]["maxLength"] = 11
        web["ReplaceProblemLanguagesRequest"]["properties"]["allowedLanguages"]["maxItems"] = 26
        with self.assertRaisesRegex(ValueError, "语言数量"):
            problem_files(web, "test")
        for name in ("AdminProblem", "ProblemDetail"):
            web[name]["properties"]["allowedLanguages"]["maxItems"] = 26
        files = problem_files(web, "test")
        self.assertEqual(len(files), 1)
        self.assertIn('problem-module', str(next(iter(files))))
        for dto in files.values():
            self.assertIn("@Max(77) int ordinal", dto)
            self.assertIn("@CodePointLength(max = 11)", dto)
            self.assertIn("MAX_LANGUAGES = 26;", dto)
            self.assertIn("@Size(min = 1, max = MAX_LANGUAGES)", dto)

    def test_language_pattern_has_one_web_and_java_source(self) -> None:
        doc = load("web-api.openapi.json")
        web = doc["components"]["schemas"]
        web["LanguageId"]["pattern"] = "^sample$"
        web["CalibrateProblemRequest"]["properties"]["languageId"]["pattern"] = "^sample$"
        web["CreateProblemRequest"]["properties"]["languageId"]["pattern"] = "^sample$"
        with patch("generate_contracts.load", side_effect=lambda key: (
                doc if key == "web-api.openapi.json" else load(key))):
            files = state_files()
            java, = (value for name, value in files.items() if name.endswith("/States.java"))
            ts, = (value for name, value in files.items() if name.endswith("/states.ts"))
            self.assertIn('LANGUAGE_ID_PATTERN = "^sample$"', java)
            self.assertIn('languageIdPattern = new RegExp("^sample$")', ts)
            self.assertIn('LanguageIDExpr = "sample"', files["apps/judge-engine/internal/contract/language.go"])

    def test_common_patterns_are_not_redeclared_in_runtime_code(self) -> None:
        _, error = state_values()
        language = load("web-api.openapi.json")["components"]["schemas"]["LanguageId"]["pattern"]
        duplicates = []
        for directory, glob in (("server", "*/src/main/java/**/*.java"), ("judge-engine", "**/*.go"),
                                ("web/src", "**/*.ts"), ("web/src", "**/*.tsx")):
            for path in (ROOT / "apps" / directory).glob(glob):
                if path.name.endswith(("_test.go", ".test.ts", ".test.tsx")):
                    continue
                source = path.read_text(encoding="utf-8")
                if "Code generated" in source[:180] or "generated" in path.parts:
                    continue
                if any(pattern[1:-1] in source for pattern in (language, error)):
                    duplicates.append(str(path.relative_to(ROOT)))
        self.assertEqual(duplicates, [], "使用契约生成的语言编号和错误码格式")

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
