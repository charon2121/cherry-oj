#!/usr/bin/env python3
"""contracts/ 的跨语言通用结构与安全边界测试（单语言细节由 Go/Java 各自契约测试守护）。"""

from __future__ import annotations

import hashlib
import json
import unittest
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable, Iterator

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = ROOT / "contracts"
EXPECTED_CONTRACTS = frozenset({
    "judge.schema.json", "calibration.schema.json", "custom-run-internal.schema.json",
    "judge-node.schema.json", "submission.json", "problem-judge-snapshot.schema.json",
    "problem-test-data.schema.json", "problem-authoring.schema.json", "problem-package.schema.json",
    "execution-profile.schema.json", "judge-input.schema.json",
    "languages.json", "verdict.json", "web-api.openapi.json",
    "task-message.schema.json", "runtime-config.schema.json",
})
REMOVED_VERSION_FIELDS = frozenset({"problemVersionId", "problemVersionNo", "testDataVersionId", "testDataContentSha256"})
W3C_TRACE = {"propagation": "w3c-trace-context", "headers": ["traceparent", "tracestate"], "baggage": False}


@lru_cache(maxsize=None)
def load(name: str) -> dict[str, Any]:
    return json.loads((CONTRACTS / name).read_text(encoding="utf-8"))


def all_contracts() -> tuple[tuple[str, dict[str, Any]], ...]:
    return tuple((p.name, load(p.name)) for p in sorted(CONTRACTS.glob("*.json")))


def walk(value: Any) -> Iterator[Any]:
    yield value
    for child in (value.values() if isinstance(value, dict) else value if isinstance(value, list) else ()):
        yield from walk(child)


def resolve_pointer(document: Any, fragment: str) -> Any:
    if not fragment:
        return document
    if not fragment.startswith("/"):
        raise AssertionError(f"只支持 JSON Pointer fragment，得到 #{fragment}")
    cur = document
    for part in fragment[1:].split("/"):
        key = part.replace("~1", "/").replace("~0", "~")
        cur = cur[int(key)] if isinstance(cur, list) else cur[key]
    return cur


class ContractsTest(unittest.TestCase):
    def assert_keys(self, mapping: Iterable[str], present: Iterable[str] = (), absent: Iterable[str] = (), msg: Any = None) -> None:
        keys = set(mapping)
        self.assertTrue(set(present) <= keys, msg)
        self.assertTrue(set(absent).isdisjoint(keys), msg)

    def assert_transport(self, doc: dict[str, Any], expected: dict[str, Any], msg: Any = None) -> None:
        ctx = doc["x-transport-context"]
        for key, value in expected.items():
            (self.assertIs if isinstance(value, bool) else self.assertEqual)(ctx[key], value, msg)

    def test_expected_contracts_and_no_removed_version_fields(self) -> None:
        self.assertEqual({path.name for path in CONTRACTS.glob("*.json")}, EXPECTED_CONTRACTS)
        for name, doc in all_contracts():
            for node in walk(doc):
                if not isinstance(node, dict):
                    continue
                self.assertTrue(REMOVED_VERSION_FIELDS.isdisjoint(node), f"{name}: 仍含版本字段")
                if isinstance(props := node.get("properties"), dict):
                    self.assertTrue(REMOVED_VERSION_FIELDS.isdisjoint(props), f"{name}: properties 仍含版本字段")

    def test_documented_problem_package_matches_its_header_and_ordered_digest(self) -> None:
        protocol = (ROOT / "docs/protocols/problem-package.md").read_text(encoding="utf-8")
        example = json.loads(protocol.split("```json\n", 1)[1].split("\n```", 1)[0])
        schema = load("problem-package.schema.json")
        for key in ("format", "schemaVersion"):
            self.assertEqual(example[key], schema["properties"][key]["const"])
        digest = hashlib.sha256()
        for case in example["testData"]["testcases"]:
            for field, ext in (("input", "in"), ("output", "out")):
                file_hash = hashlib.sha256(case[field].encode("utf-8")).hexdigest()
                digest.update(f"{file_hash}  {case['name']}.{ext}\n".encode("ascii"))
        self.assertEqual(digest.hexdigest(), example["testData"]["digest"])

    def test_all_local_refs_and_examples_valid(self) -> None:
        for name, doc in all_contracts():
            for node in walk(doc):
                if not isinstance(node, dict):
                    continue
                if "$ref" in node and not node["$ref"].startswith(("http://", "https://")):
                    ref = node["$ref"]
                    filename, sep, fragment = ref.partition("#")
                    target = filename or name
                    self.assertTrue((CONTRACTS / target).is_file(), f"{name}: $ref 文件不存在: {ref}")
                    try:
                        resolve_pointer(load(target), fragment if sep else "")
                    except (KeyError, IndexError, ValueError, TypeError) as error:
                        self.fail(f"{name}: 无法解析 $ref {ref}: {error}")
                if "examples" in node:
                    req, props = set(node.get("required", [])), set(node.get("properties", {}))
                    for ex in (e for e in node["examples"] if isinstance(e, dict)):
                        self.assertFalse(req - set(ex), f"{name}: example 缺少 {sorted(req - set(ex))}")
                        if node.get("additionalProperties") is False:
                            self.assertFalse(set(ex) - props, f"{name}: example 含未知字段 {sorted(set(ex) - props)}")

    def test_task_notifications_are_closed_and_route_by_kind(self) -> None:
        schema = load("task-message.schema.json")
        fields = {"version", "eventId", "kind", "taskId", "attemptNo"}
        self.assertEqual(set(schema["properties"]), fields)
        self.assertEqual(set(schema["required"]), fields)
        self.assertIs(schema["additionalProperties"], False)
        self.assertEqual(schema["x-max-utf8-bytes"], 1024)
        transport = schema["x-transport"]
        self.assertEqual(transport["exchange"], "cherry.tasks.v1")
        self.assertEqual(transport["exchangeType"], "direct")
        self.assertEqual(transport["queueType"], "quorum")
        self.assertEqual(transport["routingKeys"], {
            "JUDGE": "judge.v1", "AUTHORING": "authoring.v1", "AGENT": "agent.v1",
        })
        for key in ("durable", "queueNameEqualsRoutingKey", "persistent", "mandatory", "publisherConfirms", "manualAck"):
            self.assertIs(transport[key], True, key)
        self.assertEqual(set(schema["properties"]["kind"]["enum"]), set(transport["routingKeys"]))
        self.assertEqual({msg["kind"] for msg in schema["examples"]}, set(transport["routingKeys"]))
        protocol = (ROOT / "docs/protocols/task-messages.md").read_text(encoding="utf-8")
        example = json.loads(protocol.split("```json\n", 1)[1].split("\n```", 1)[0])
        self.assertIn(example, schema["examples"])

    def test_http_security_boundaries(self) -> None:
        forbidden_out = ("source", "completeSource", "output", "diff", "testcaseResults", "stdout", "stderr")
        schema = load("web-api.openapi.json")["components"]["schemas"]["SubmissionData"]
        self.assertIs(schema["additionalProperties"], False)
        self.assert_keys(schema["properties"], absent=forbidden_out)

        judge = load("judge.schema.json")
        self.assert_transport(judge, {"carrier": "http-headers", "requestIdHeader": "X-Request-Id", **W3C_TRACE})
        self.assert_keys(judge["definitions"]["JudgeRequest"]["properties"],
                         absent=("requestId", "traceId", "spanId", "traceparent", "tracestate"))

    def test_web_api_envelope_and_auth_boundaries(self) -> None:
        doc = load("web-api.openapi.json")
        paths, schemas = doc["paths"], doc["components"]["schemas"]
        self.assertEqual(doc["openapi"], "3.1.2")
        self.assertEqual(set(schemas["ProblemListSuccess"]["required"]), {"data", "meta"})
        self.assert_keys(schemas["ApiProblem"]["required"], ("type", "title", "status", "code", "meta"))
        self.assert_keys(schemas["CreateSubmissionRequest"]["properties"], absent=("userId",))
        self.assertEqual(schemas["CreateSubmissionRequest"]["properties"]["source"]["x-max-utf8-bytes"], 262144)
        self.assertEqual(set(paths["/api/submission-requests/{key}"]), {"get"})

        sec = doc["components"]["securitySchemes"]["cookieAuth"]
        self.assertEqual((sec["in"], sec["name"]), ("cookie", "CHERRY_SESSION"))
        self.assert_keys(schemas["UserAccountData"]["properties"],
                         absent=("password", "passwordHash", "jwt", "accessToken", "refreshToken", "loginGrant", "sessionVersion"))
        self.assertTrue(schemas["Password"].get("writeOnly"))
        mutations = ("/api/auth/logout", "/api/auth/password/change", "/api/admin/users",
                     "/api/admin/users/{userId}/status", "/api/admin/users/{userId}/password-reset")
        for path in mutations:
            for method, op in paths[path].items():
                if method in {"post", "patch", "put", "delete"}:
                    self.assertIn("#/components/parameters/CsrfToken", {i.get("$ref") for i in op.get("parameters", [])}, f"{method} {path}")
        for path in ("/api/auth/csrf", "/api/auth/session"):
            self.assertEqual(paths[path]["get"]["responses"]["200"]["headers"]["Cache-Control"]["schema"]["const"], "no-store")

    def test_agent_connection_never_returns_credentials(self) -> None:
        doc = load("web-api.openapi.json")
        paths = doc["paths"]["/api/admin/agent/config"]
        schemas = doc["components"]["schemas"]
        self.assertEqual(set(paths), {"get", "put", "delete"})
        for request in ("AgentConfigUpdate", "AgentConnectionRequest"):
            self.assertTrue(schemas[request]["properties"]["apiKey"]["writeOnly"])
        self.assert_keys(schemas["AgentConfig"]["required"],
                         present=("baseUrl", "model", "version", "hasApiKey", "enabled", "tasksEnabled",
                                  "defaultConnectionId", "connections"))
        self.assertEqual(schemas["AgentConfig"]["properties"]["connections"]["maxItems"], 32)
        for response_type in ("AgentConfig", "AgentConnection"):
            self.assert_keys(schemas[response_type]["properties"], absent=("apiKey", "encryptedKey", "ownerId"))
        for method, status in (("get", "200"), ("put", "200"), ("delete", "204")):
            response = paths[method]["responses"][status]
            self.assertEqual(response["headers"]["Cache-Control"]["schema"]["const"], "no-store")
            if method != "delete":
                self.assertEqual(response["content"]["application/json"]["schema"]["$ref"],
                                 "#/components/schemas/AgentConfigSuccess")

    def test_all_admin_writes_bind_the_expected_actor(self) -> None:
        doc = load("web-api.openapi.json")
        header = doc["components"]["parameters"]["ExpectedAdminId"]
        self.assertEqual((header["name"], header["in"], header["required"], header["schema"]["format"]),
                         ("X-Expected-User-Id", "header", True, "uuid"))
        for path, methods in doc["paths"].items():
            if not path.startswith("/api/admin/"):
                continue
            for method, op in methods.items():
                if method not in {"post", "put", "patch", "delete"}:
                    continue
                names = [p.get("$ref") for p in op["parameters"]]
                self.assertEqual(names.count("#/components/parameters/ExpectedAdminId"), 1, path)
                self.assertTrue({"400", "409"}.issubset(op["responses"]), path)

    def test_calibration_and_formal_submission_share_verdicts(self) -> None:
        schemas = load("web-api.openapi.json")["components"]["schemas"]
        expected = set(load("verdict.json")["enum"]) - {"RAN"}
        self.assertEqual(set(schemas["JudgeVerdict"]["enum"]), expected)
        self.assertEqual(set(schemas["SubmissionData"]["properties"]["verdict"]["enum"]), expected)
        self.assertEqual(schemas["BenchmarkSummary"]["properties"]["verdict"]["$ref"],
                         "#/components/schemas/JudgeVerdict")

    def test_admin_batch_keeps_execution_profiles_private(self) -> None:
        defs = load("calibration.schema.json")["definitions"]
        request = defs["ProblemReadinessRequest"]["properties"]["languageIds"]
        self.assertIs(request["uniqueItems"], True)
        admin = defs["AdminReadinessBatch"]["properties"]["languages"]
        for array in (request, admin):
            self.assertEqual((array["minItems"], array["maxItems"]), (1, 32))
        self.assertEqual(admin["items"]["$ref"], "#/definitions/AdminLanguageReadiness")
        row = defs["AdminLanguageReadiness"]
        self.assertEqual(set(row["required"]), {"languageId", "readiness"})
        self.assertEqual(row["properties"]["readiness"]["$ref"], "#/definitions/Readiness")
        self.assertIn("executionProfile", defs["Readiness"]["properties"])
        self.assertIn("calibratedAt", defs["ExecutionProfile"]["properties"])
        public = defs["ProblemLanguageReadiness"]
        self.assertIs(public["additionalProperties"], False)
        self.assertEqual(set(public["properties"]), {"languageId", "ready", "checks"})

    def test_manual_limits_require_explicit_preconditions_without_source(self) -> None:
        web = load("web-api.openapi.json")
        schemas = web["components"]["schemas"]
        internal = load("calibration.schema.json")["definitions"]
        operation = web["paths"]["/api/admin/problems/{problemId}/limits"]["put"]
        self.assertIn("204", operation["responses"])
        self.assertIn("#/components/parameters/CsrfToken", {p.get("$ref") for p in operation["parameters"]})
        fields = {"languageId", "kind", "cpuNs", "memoryBytes", "clockNs", "testDataDigest", "expectedCalibrationId"}
        for schema, extra in ((schemas, set()), (internal, {"problemId", "maxTestcaseIoBytes", "testcaseCount"})):
            request = schema["SetProblemLimitsRequest"]
            self.assertEqual(set(request["required"]), fields | extra)
            self.assertEqual(set(request["properties"]), fields | extra)
            self.assertFalse(request["additionalProperties"])
            for field in ("clockNs", "expectedCalibrationId"):
                self.assertIn("null", request["properties"][field]["type"])
        for limit in (schemas["ProblemLanguageLimits"], internal["LanguageLimits"]):
            self.assertNotIn("method", limit["required"])
            self.assertEqual(set(limit["properties"]["method"]["enum"]), {"MANUAL", "BENCHMARK", None})

    def test_published_data_switch_and_frozen_inputs_agree(self) -> None:
        web = load("web-api.openapi.json")["paths"]["/api/admin/problems/{problemId}/test-data"]
        prepare = load("calibration.schema.json")["definitions"]["PrepareLimitsRequest"]
        digest = load("problem-test-data.schema.json")["properties"]["digest"]["pattern"]
        self.assertIn("limitSetId", prepare["required"])
        self.assertNotIn("previousLimitSetId", prepare["required"])
        for name in ("baseDigest", "testDataDigest"):
            self.assertEqual(prepare["properties"][name]["pattern"], digest)
        ids = prepare["properties"]["calibrationIds"]
        self.assertEqual((ids["minItems"], ids["maxItems"], ids["uniqueItems"]), (1, 32, True))
        for method in ("patch", "put"):
            headers = {p["name"]: p for p in web[method]["parameters"] if p.get("in") == "header"}
            expected = f"^(NONE|{digest[1:-1]})$" if method == "put" else digest
            self.assertEqual(headers["X-Test-Data-Base"]["schema"]["pattern"], expected)
            reuse = headers["X-Reuse-Limits"]["schema"]
            self.assertEqual(reuse["maxLength"], 37 * ids["maxItems"] - 1)
            uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
            self.assertEqual(reuse["pattern"], f"^{uuid}(,{uuid}){{0,{ids['maxItems'] - 1}}}$")
            self.assertFalse(any(h.get("required") for h in headers.values()))
            self.assertTrue({"200", "400", "409"}.issubset(web[method]["responses"]))
        for name in ("execution-profile", "judge-input"):
            schema = load(f"{name}.schema.json")
            self.assertIn("testDataDigest", schema["required"])
            fields = schema["properties"]
            self.assertEqual(fields["testDataDigest"]["type"], "string")
            self.assertEqual(fields["testDataDigest"]["pattern"], digest)
            for example in schema["examples"]:
                self.assertRegex(example["testDataDigest"], digest)
            self.assertNotIn("testDataLocation", fields)

    def test_language_id_pattern_across_protocols(self) -> None:
        pattern = load("web-api.openapi.json")["components"]["schemas"]["LanguageId"]["pattern"]
        for name, doc in all_contracts():
            for node in walk(doc):
                if not isinstance(node, dict):
                    continue
                for field in ("languageId", "baseLanguageId", "LanguageId", "languageIds", "languages"):
                    spec = node.get(field)
                    if not isinstance(spec, dict):
                        continue
                    field_type = spec.get("items", spec)
                    if "pattern" in field_type:
                        self.assertEqual(field_type["pattern"], pattern, (name, field))
        # 部署工具在没有应用依赖的独立机器运行，仍需与节点使用相同的白名单。
        for file in ("install/render.py", "rootfs/artifacts.py"):
            source = (ROOT / "deploy/sandbox-linux" / file).read_text(encoding="utf-8")
            self.assertIn(f"LANGUAGE = re.compile(r'{pattern[1:-1]}')", source, file)

    def test_language_files_and_core_dependencies(self) -> None:
        for lang, entry in load("languages.json")["languages"].items():
            names = entry["files"]
            self.assertEqual(set(names), {"driverFile", "solutionFile"}, lang)
            self.assertNotEqual(names["driverFile"], names["solutionFile"], lang)
            self.assertIsNotNone(names["driverFile"], lang)
            for filename in (n for n in names.values() if n is not None):
                self.assertRegex(filename, r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$", lang)
        for name, schema in (
            ("judge-input.schema.json", load("judge-input.schema.json")),
            ("custom-run-internal.schema.json", load("custom-run-internal.schema.json")),
            ("calibration.schema.json", load("calibration.schema.json")["definitions"]["CalibrationRequest"]),
        ):
            deps = schema["dependencies"]
            src = "referenceSolutionSource" if "referenceSolutionSource" in deps else "solutionSource"
            self.assertIn("solutionPrefixLineCount", deps[src], name)
            self.assertIn(src, deps["solutionPrefixLineCount"], name)


if __name__ == "__main__":
    unittest.main()
