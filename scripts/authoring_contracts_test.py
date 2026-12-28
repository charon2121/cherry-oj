"""检查现行执行器文件额度，以及构建各阶段约束不一致时生成器能否拦截。"""

import json
import unittest
from pathlib import Path

from authoring_contracts import authoring_limits, check_package_tools, generator_parameters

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
            (self.defs["GenerateCases"], "maxItems"),
            (self.defs["GenerateCases"]["items"]["properties"]["generatorInput"], "maxLength"),
            (self.defs["RunnerCase"]["properties"]["sampleInput"], "maxLength"),
        ):
            field[key] += 1
            with self.assertRaisesRegex(ValueError, "容量不一致"):
                authoring_limits(self.defs)
            field[key] -= 1

    def test_generate_parameters_are_standalone_and_bound_to_the_job_mode(self) -> None:
        web = json.loads(SCHEMA.with_name("web-api.openapi.json").read_text(encoding="utf-8"))["components"]["schemas"]
        tool = generator_parameters(web, self.defs)
        self.assertNotIn("$ref", json.dumps(tool))
        self.assertNotIn("mode", tool["properties"])
        self.assertEqual(tool["properties"]["cases"], self.defs["GenerateCases"])
        web["AgentTestDataGenerateArguments"]["properties"]["cases"]["$ref"] = "#/unsafe"
        with self.assertRaisesRegex(ValueError, "cases"):
            generator_parameters(web, self.defs)
        self.defs["RunnerGenerateInput"]["properties"]["mode"]["const"] = "ANSWERS_ONLY"
        with self.assertRaisesRegex(ValueError, "构建模式"):
            authoring_limits(self.defs)

    def test_package_sources_and_resource_limits_must_agree_with_runner(self) -> None:
        package = json.loads(SCHEMA.with_name("problem-package.schema.json").read_text(encoding="utf-8"))["$defs"]
        limits = authoring_limits(self.defs)
        check_package_tools(package, limits)
        for spec, key in (
            (package["ToolSource"], "x-max-utf8-bytes"),
            (package["GenerationCase"]["properties"]["generatorInput"], "maxLength"),
            (package["BuildLimits"]["properties"]["cpuNs"], "maximum"),
            (package["AuthoringLanguage"]["properties"]["wrongSolutions"], "maxItems"),
        ):
            with self.subTest(key=key):
                spec[key] += 1
                with self.assertRaisesRegex(ValueError, "容量不一致"):
                    check_package_tools(package, limits)
                spec[key] -= 1
        package["WrongSolution"]["properties"]["source"] = {"type": "string"}
        with self.assertRaisesRegex(ValueError, "ToolSource"):
            check_package_tools(package, limits)

    def test_description_only_limit_changes_must_be_reviewed(self) -> None:
        self.defs["RunnerResult"]["description"] = "report.txt 上限 2 MiB"
        with self.assertRaisesRegex(ValueError, "请核对出题文件容量"):
            authoring_limits(self.defs)


if __name__ == "__main__":
    unittest.main()
