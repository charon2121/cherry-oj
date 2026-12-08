#!/usr/bin/env python3
"""contracts/ 的轻量结构测试，只依赖 Python 标准库。"""

from __future__ import annotations

import hashlib
import json
import unittest
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = ROOT / "contracts"


def load(name: str) -> dict[str, Any]:
    with (CONTRACTS / name).open(encoding="utf-8") as file:
        return json.load(file)


def walk(value: Any):
    yield value
    if isinstance(value, dict):
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def resolve_pointer(document: Any, fragment: str) -> Any:
    if not fragment:
        return document
    if not fragment.startswith("/"):
        raise AssertionError(f"只支持 JSON Pointer fragment，得到 #{fragment}")
    current = document
    for raw_part in fragment[1:].split("/"):
        part = raw_part.replace("~1", "/").replace("~0", "~")
        current = current[int(part)] if isinstance(current, list) else current[part]
    return current


class ContractsTest(unittest.TestCase):
    def test_expected_contracts_exist(self) -> None:
        expected = {
            "judge.schema.json",
            "calibration.schema.json",
            "custom-run-internal.schema.json",
            "judge-node.schema.json",
            "submission.json",
            "problem-judge-snapshot.schema.json",
            "problem-test-data.schema.json",
            "problem-authoring.schema.json",
            "problem-package.schema.json",
            "execution-profile.schema.json",
            "judge-input.schema.json",
            "judge-events.schema.json",
            "languages.json",
            "verdict.json",
            "web-api.openapi.json",
            "submission-internal.openapi.json",
        }
        self.assertEqual({path.name for path in CONTRACTS.glob("*.json")}, expected)

    def test_documented_problem_package_matches_its_header_and_ordered_digest(self) -> None:
        protocol = (ROOT / "docs/protocols/problem-package.md").read_text(encoding="utf-8")
        example = json.loads(protocol.split("```json\n", 1)[1].split("\n```", 1)[0])
        schema = load("problem-package.schema.json")
        for key in ("format", "schemaVersion"):
            self.assertEqual(example[key], schema["properties"][key]["const"])

        data = example["testData"]
        digest = hashlib.sha256()
        for case in data["testcases"]:
            for field, extension in (("input", "in"), ("output", "out")):
                file_hash = hashlib.sha256(case[field].encode("utf-8")).hexdigest()
                digest.update(f"{file_hash}  {case['name']}.{extension}\n".encode("ascii"))
        self.assertEqual(digest.hexdigest(), data["digest"])

    def test_all_local_refs_resolve(self) -> None:
        for path in CONTRACTS.glob("*.json"):
            document = load(path.name)
            for node in walk(document):
                if not isinstance(node, dict) or "$ref" not in node:
                    continue
                ref = node["$ref"]
                if ref.startswith("http://") or ref.startswith("https://"):
                    continue
                filename, separator, fragment = ref.partition("#")
                target_name = filename or path.name
                target_path = CONTRACTS / target_name
                self.assertTrue(target_path.is_file(), f"{path.name}: $ref 文件不存在: {ref}")
                target = load(target_name)
                try:
                    resolve_pointer(target, fragment if separator else "")
                except (KeyError, IndexError, ValueError, TypeError) as error:
                    self.fail(f"{path.name}: 无法解析 $ref {ref}: {error}")

    def test_examples_cover_required_fields(self) -> None:
        for path in CONTRACTS.glob("*.json"):
            for node in walk(load(path.name)):
                if not isinstance(node, dict) or "examples" not in node:
                    continue
                required = set(node.get("required", []))
                properties = set(node.get("properties", {}))
                for example in node["examples"]:
                    if not isinstance(example, dict):
                        continue
                    self.assertFalse(
                        required - set(example),
                        f"{path.name}: example 缺少 {sorted(required - set(example))}",
                    )
                    if node.get("additionalProperties") is False:
                        self.assertFalse(
                            set(example) - properties,
                            f"{path.name}: example 含未知字段 {sorted(set(example) - properties)}",
                        )

    def test_judge_v2_names_are_the_only_resource_names(self) -> None:
        definitions = load("judge.schema.json")["definitions"]
        request = definitions["JudgeRequest"]
        result = definitions["JudgeResult"]
        testcase_result = definitions["TestcaseResult"]

        self.assertTrue({"problemId", "languageId"}.issubset(request["required"]))
        # 测试数据靠地址交付（docs/protocols/testdata.md）；地址只在 submit 模式必填，所以不进 required。
        self.assertIn("testDataLocation", request["properties"])
        self.assertNotIn("testDataLocation", request["required"])
        self.assertIn("testDataDigest", result["properties"])
        self.assertNotIn("language", request["properties"])
        self.assertNotIn("environmentFingerprint", result["properties"])
        for schema in (result, testcase_result):
            self.assertIn("cpuNs", schema["properties"])
            self.assertIn("memoryBytes", schema["properties"])
            self.assertNotIn("time", schema["properties"])
            self.assertNotIn("memory", schema["properties"])
        self.assertIn("testcaseResults", result["properties"])
        self.assertNotIn("cases", result["properties"])

    def test_problem_and_test_data_versions_do_not_exist(self) -> None:
        removed = {
            "problemVersionId",
            "problemVersionNo",
            "testDataVersionId",
            "testDataContentSha256",
        }
        for path in CONTRACTS.glob("*.json"):
            for node in walk(load(path.name)):
                if isinstance(node, dict):
                    self.assertTrue(removed.isdisjoint(node), f"{path.name}: 仍含 {sorted(removed & set(node))}")
                    properties = node.get("properties")
                    if isinstance(properties, dict):
                        self.assertTrue(removed.isdisjoint(properties), f"{path.name}: properties 仍含版本字段")

    def test_install_and_receipt_are_gone_from_node_protocol(self) -> None:
        definitions = load("judge-node.schema.json")["$defs"]
        self.assertEqual(set(definitions), {"Registration", "Heartbeat", "Lease", "Error"})

    def test_event_payloads_are_closed_and_source_free(self) -> None:
        document = load("judge-events.schema.json")
        definitions = document["definitions"]
        payload_names = ("JudgeRequested", "JudgeStarted", "JudgeCompleted", "JudgeFailed")
        forbidden = {
            "source",
            "completeSource",
            "judgeTemplate",
            "testData",
            "password",
            "jwt",
            "token",
        }
        for name in payload_names:
            payload = definitions[name]
            self.assertIs(payload.get("additionalProperties"), False, name)
            self.assertTrue(forbidden.isdisjoint(payload["properties"]), name)

        requested = definitions["JudgeRequested"]
        self.assertEqual(
            set(requested["properties"]),
            {"submissionId", "judgeInputContractVersion"},
        )

        context = document["x-transport-context"]
        self.assertEqual(context["carrier"], "kafka-headers")
        self.assertEqual(context["propagation"], "w3c-trace-context")
        self.assertEqual(context["headers"], ["traceparent", "tracestate"])
        self.assertIs(context["baggage"], False)

        trace_id = definitions["EventEnvelope"]["properties"]["traceId"]
        self.assertEqual(trace_id["pattern"], "^[0-9a-f]{32}$")
        for example in document["examples"]:
            value = example["traceId"]
            self.assertEqual(len(value), 32)
            self.assertTrue(all(char in "0123456789abcdef" for char in value))

    def test_formal_results_cannot_carry_hidden_output(self) -> None:
        definitions = load("judge-events.schema.json")["definitions"]
        self.assertEqual(definitions["JudgeCompleted"]["properties"]["result"]["$ref"],
                         "#/definitions/SafeJudgeResult")
        for schema in (definitions["SafeJudgeResult"],
                       load("web-api.openapi.json")["components"]["schemas"]["SubmissionData"]):
            self.assertIs(schema["additionalProperties"], False)
            for forbidden in ("source", "completeSource", "output", "diff", "testcaseResults", "stdout", "stderr"):
                self.assertNotIn(forbidden, schema["properties"])

    def test_submission_creation_and_recovery_contract(self) -> None:
        document = load("web-api.openapi.json")
        request = document["components"]["schemas"]["CreateSubmissionRequest"]
        self.assertNotIn("userId", request["properties"])
        self.assertEqual(request["properties"]["source"]["x-max-utf8-bytes"], 262144)
        self.assertEqual(set(request["required"]), {"problemId", "languageId", "source"})
        self.assertEqual(set(document["paths"]["/api/submission-requests/{key}"]), {"get"})
        self.assertTrue({"200", "201"}.issubset(document["paths"]["/api/submissions"]["post"]["responses"]))

    def test_http_contracts_keep_tracking_context_out_of_bodies(self) -> None:
        for name, request_definition in (
            ("judge.schema.json", "JudgeRequest"),
        ):
            document = load(name)
            context = document["x-transport-context"]
            self.assertEqual(context["carrier"], "http-headers", name)
            self.assertEqual(context["propagation"], "w3c-trace-context", name)
            self.assertEqual(context["headers"], ["traceparent", "tracestate"], name)
            self.assertIs(context["baggage"], False, name)
            self.assertEqual(context["requestIdHeader"], "X-Request-Id", name)

            properties = document["definitions"][request_definition]["properties"]
            self.assertTrue(
                {"requestId", "traceId", "spanId", "traceparent", "tracestate"}.isdisjoint(
                    properties
                ),
                name,
            )

    def test_web_api_uses_envelope_and_problem_details(self) -> None:
        document = load("web-api.openapi.json")
        self.assertEqual(document["openapi"], "3.1.2")

        schemas = document["components"]["schemas"]
        self.assertEqual(set(schemas["ProblemListSuccess"]["required"]), {"data", "meta"})
        self.assertEqual(set(schemas["ApiMeta"]["required"]), {"requestId"})
        self.assertTrue(
            {"type", "title", "status", "code", "meta"}.issubset(
                schemas["ApiProblem"]["required"]
            )
        )

        problem_list_responses = document["paths"]["/api/problems"]["get"]["responses"]
        success = problem_list_responses["200"]
        self.assertIn("X-Request-Id", success["headers"])
        self.assertEqual(
            success["content"]["application/json"]["schema"]["$ref"],
            "#/components/schemas/ProblemListSuccess",
        )

        problem_response = document["components"]["responses"]["ApiProblemResponse"]
        self.assertIn("X-Request-Id", problem_response["headers"])
        self.assertEqual(
            problem_response["content"]["application/problem+json"]["schema"]["$ref"],
            "#/components/schemas/ApiProblem",
        )

    def test_web_api_request_ids_match_in_examples(self) -> None:
        document = load("web-api.openapi.json")
        success = document["paths"]["/api/problems"]["get"]["responses"]["200"]
        success_example = success["content"]["application/json"]["example"]
        problem_response = document["components"]["responses"]["ApiProblemResponse"]
        problem_example = problem_response["content"]["application/problem+json"]["example"]

        self.assertEqual(
            success_example["meta"]["requestId"],
            document["components"]["schemas"]["ApiMeta"]["examples"][0]["requestId"],
        )
        self.assertIn(problem_example["meta"]["requestId"], problem_example["instance"])

    def test_web_auth_contract_keeps_credentials_server_side(self) -> None:
        document = load("web-api.openapi.json")
        paths = document["paths"]
        expected = {
            "/api/auth/csrf",
            "/api/auth/session",
            "/api/auth/login",
            "/api/auth/logout",
            "/api/auth/password/change",
            "/api/admin/users",
            "/api/admin/users/{userId}/status",
            "/api/admin/users/{userId}/password-reset",
        }
        self.assertTrue(expected.issubset(paths))

        security = document["components"]["securitySchemes"]["cookieAuth"]
        self.assertEqual(security["in"], "cookie")
        self.assertEqual(security["name"], "CHERRY_SESSION")

        schemas = document["components"]["schemas"]
        public_user = set(schemas["UserAccountData"]["properties"])
        self.assertTrue(
            {
                "password",
                "passwordHash",
                "jwt",
                "accessToken",
                "refreshToken",
                "loginGrant",
                "sessionVersion",
            }.isdisjoint(public_user)
        )
        self.assertTrue(schemas["Password"].get("writeOnly"))
        self.assertTrue(
            schemas["CreateUserData"]["properties"]["temporaryPassword"]["$ref"].endswith(
                "/Password"
            )
        )

        for path in (
            "/api/auth/logout",
            "/api/auth/password/change",
            "/api/admin/users",
            "/api/admin/users/{userId}/status",
            "/api/admin/users/{userId}/password-reset",
        ):
            operations = paths[path]
            for method, operation in operations.items():
                if method not in {"post", "patch", "put", "delete"}:
                    continue
                refs = {item.get("$ref") for item in operation.get("parameters", [])}
                self.assertIn("#/components/parameters/CsrfToken", refs, f"{method} {path}")

        for path in ("/api/auth/csrf", "/api/auth/session"):
            response = paths[path]["get"]["responses"]["200"]
            self.assertEqual(response["headers"]["Cache-Control"]["schema"]["const"], "no-store")


    def test_language_files_are_plain_names(self) -> None:
        # judge 按这里的名字写文件，judging-service 按它识别报错里的用户文件：名字必须是不含路径的普通文件名。
        languages = load("languages.json")["languages"]
        self.assertEqual(languages["cpp"]["files"], {"driverFile": "Main.cpp", "solutionFile": "solution.cpp"})
        for language, entry in languages.items():
            self.assertTrue({"files", "requiresCompilation"} <= set(entry), language)
            self.assertTrue(set(entry) <= {"files", "limitModel", "requiresCompilation"}, language)
            self.assertIsInstance(entry["requiresCompilation"], bool, language)
            names = entry["files"]
            self.assertEqual(set(names), {"driverFile", "solutionFile"}, language)
            self.assertNotEqual(names["driverFile"], names["solutionFile"], language)
            for name in names.values():
                if name is None:
                    continue  # solutionFile 为 null：该语言不支持核心代码模式
                self.assertRegex(name, r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$", language)
            self.assertIsNotNone(names["driverFile"], language)

    def test_core_solution_fields_travel_together(self) -> None:
        # 用户文件与前缀行数缺一个，报错行号就无法换算：契约必须要求它们同时出现或同时缺席。
        for name, schema in (
            ("judge-input.schema.json", load("judge-input.schema.json")),
            ("custom-run-internal.schema.json", load("custom-run-internal.schema.json")),
            ("calibration.schema.json", load("calibration.schema.json")["definitions"]["CalibrationRequest"]),
        ):
            dependencies = schema["dependencies"]
            source = "referenceSolutionSource" if "referenceSolutionSource" in dependencies else "solutionSource"
            self.assertIn("solutionPrefixLineCount", dependencies[source], name)
            self.assertIn(source, dependencies["solutionPrefixLineCount"], name)

        snapshot = load("problem-judge-snapshot.schema.json")["allOf"][0]
        self.assertEqual(snapshot["if"]["properties"]["codeMode"]["const"], "CORE")
        self.assertEqual(set(snapshot["then"]["required"]), {"judgeTemplate", "solutionPrefix"})

    def test_language_limit_models_follow_the_protocol(self) -> None:
        # docs/protocols/limits.md 第 3 节：字段齐全、单位与取值范围；cpp 是“C++ 当量”的定义，必须恒等。
        languages = load("languages.json")["languages"]
        self.assertIn("cpp", languages)
        fields = {
            "cpuFactorPermille", "cpuFactorCapPermille", "cpuOverheadNs", "ioPicosPerByte",
            "memoryFactorPermille", "memoryOverheadBytes", "baseEligible",
        }
        for language, entry in languages.items():
            self.assertRegex(language, r"^[a-z][a-z0-9-]{0,31}$")
            model = entry.get("limitModel")
            if model is None:
                continue  # 没有拟合参数的语言只能通过覆盖标定开放。
            self.assertEqual(set(model), fields, language)
            self.assertTrue(100 <= model["cpuFactorPermille"] <= 100000, language)
            cap = model["cpuFactorCapPermille"]
            self.assertTrue(cap is None or 100 <= cap <= 100000, language)
            for name in ("cpuOverheadNs", "ioPicosPerByte", "memoryOverheadBytes"):
                self.assertIsInstance(model[name], int, (language, name))
                self.assertGreaterEqual(model[name], 0, (language, name))
            self.assertTrue(1000 <= model["memoryFactorPermille"] <= 10000, language)
            self.assertIsInstance(model["baseEligible"], bool, language)
        self.assertEqual(languages["cpp"]["limitModel"], {
            "cpuFactorPermille": 1000, "cpuFactorCapPermille": None, "cpuOverheadNs": 0, "ioPicosPerByte": 0,
            "memoryFactorPermille": 1000, "memoryOverheadBytes": 0, "baseEligible": True,
        })


if __name__ == "__main__":
    unittest.main()
