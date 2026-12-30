"""同一字段在协议与投影之间漂移时，生成阶段必须失败。"""

from __future__ import annotations

import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch

from generate_contracts import (
    NOTICE, ROOT, agent_work_parameters, driver_limits, generated_files, load, obsolete_java_files, state_files, state_values,
    verification_parameters, verdict_files,
)
from limit_contracts import limit_files
from problem_contracts import problem_files


class GeneratedContractsTest(unittest.TestCase):
    def test_environment_tools_use_closed_schemas_and_preserve_plain_replies(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        tools = agent_work_parameters(web)
        reply = tools["work_reply"]
        self.assertEqual(["text", "evidenceRunIds"], reply["required"])
        self.assertFalse(reply["additionalProperties"])
        text = reply["properties"]["text"]
        self.assertEqual(("string", 0, 16000), (text["type"], text.get("minLength", 0), text["maxLength"]))
        evidence = reply["properties"]["evidenceRunIds"]
        self.assertEqual(("array", 0, 8), (evidence["type"], evidence["minItems"], evidence["maxItems"]))
        self.assertTrue(evidence["uniqueItems"])
        self.assertEqual(tools["work_update"]["properties"]["runId"], evidence["items"])
        for method in ("resource_list", "resource_inspect", "resource_compare",
                       "resource_relations", "environment_changes"):
            self.assertEqual(tools["resource_list"], tools[method])
        for method in ("resource_list", "evidence_read", "environment_describe", "condition_wait"):
            self.assertFalse(tools[method]["additionalProperties"])
            self.assertNotIn("$ref", str(tools[method]))
        timeout = tools["condition_wait"]["properties"]["timeoutSeconds"]
        self.assertEqual((1, 86400), (timeout["minimum"], timeout["maximum"]))
        web["AgentResourceArguments"]["required"].remove("offset")
        with self.assertRaisesRegex(ValueError, "严格工具定义"):
            agent_work_parameters(web)

    def test_oracle_and_driver_consume_the_same_examples(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        self.assertNotIn("x-max-utf8-bytes", str(verification_parameters(web)))
        params = web["AgentTestDataVerifyArguments"]["properties"]
        params["cases"]["maxItems"] -= 1
        with self.assertRaisesRegex(ValueError, "自编对照"):
            verification_parameters(web)
        params["source"]["maxLength"] += 1
        with self.assertRaisesRegex(ValueError, "程序上限"):
            verification_parameters(web)

    def test_agent_case_schema_must_follow_the_problem_editor(self) -> None:
        for schema, key in (("AgentTestDataListArguments", "problemId"),
                            ("AgentTestDataEditArguments", "baseDigest"),
                            ("EditTestDataTestcase", "name")):
            api = load("web-api.openapi.json")
            api["components"]["schemas"][schema]["properties"][key]["pattern"] = "^stale$"
            with self.subTest(schema=schema), patch("generate_contracts.load", side_effect=lambda name: (
                    api if name == "web-api.openapi.json" else load(name))):
                with self.assertRaisesRegex(ValueError, "助手与工作台"):
                    state_files()

    def test_driver_probes_and_result_counts_stay_in_sync(self) -> None:
        web = load("web-api.openapi.json")["components"]["schemas"]
        cases = web["AgentVerifyDriverArguments"]["properties"]["cases"]
        cases["maxItems"] += 1
        with self.assertRaisesRegex(ValueError, "计数上限"):
            driver_limits(web)
        for key in ("total", "passed"):
            web["AgentDriverVerification"]["properties"][key]["maximum"] += 2
        with self.assertRaisesRegex(ValueError, "计数上限"):
            driver_limits(web)
        for value in web["VerificationCounts"]["properties"].values():
            value["maximum"] += 2
        self.assertEqual(driver_limits(web)["cases"], cases["maxItems"])
        cases["items"]["properties"]["input"]["x-max-utf8-bytes"] += 1
        with self.assertRaisesRegex(ValueError, "期望输出"):
            driver_limits(web)

    def test_java_outputs_belong_to_active_modules_and_match_their_packages(self) -> None:
        modules = ET.parse(ROOT / "apps/server/pom.xml").findall("{*}modules/{*}module")
        roots = {Path("apps/server", module.text, "src/main/java") for module in modules}
        for name, source in generated_files().items():
            if not name.endswith(".java"):
                continue
            with self.subTest(path=name):
                path = Path(name)
                root = next((base for base in roots if path.is_relative_to(base)), None)
                self.assertIsNotNone(root, "生成物必须进入当前 Maven 模块")
                package = ".".join(path.parent.relative_to(root).parts)
                self.assertIn(f"package {package};", source.splitlines())

    def test_retired_module_copies_are_reported_without_deleting_sources(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            old = "apps/server/old/src/main/java/example/States.java"
            current = old.replace("/old/", "/common/")
            generated = f"// {NOTICE}\npackage example;\n"
            for name, content in ((old, generated), (current, generated),
                                  (old.replace("States", "Other"), "// Code generated by another tool\n")):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
            self.assertEqual(obsolete_java_files(root, {current: generated}), [old])
            self.assertEqual((root / old).read_text(encoding="utf-8"), generated)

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

    def test_web_patterns_and_sort_default_follow_the_schema(self) -> None:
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
