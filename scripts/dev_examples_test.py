#!/usr/bin/env python3
"""在 urllib 传输层模拟 Web 入口，核对示例的会话、写入顺序和失败边界。"""

from __future__ import annotations

import io
import json
import unittest
import urllib.request
import urllib.response
from contextlib import redirect_stdout
from email.message import Message
from typing import Any
from unittest.mock import patch

from dev_examples import PROBLEMS, admin_session, create_examples

HOST = "cherry-dev-0123456789.localhost:15174"
ORIGIN = "http://" + HOST
OWNER = "019c8e42-7f70-7000-8000-000000000001"
ID = "019c8e42-7f70-7000-8000-000000000101"
CORE_ID = "019c8e42-7f70-7000-8000-000000000201"


class DevExamplesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.calls: list[tuple[str, str, dict[str, Any]]] = []
        self.status = 200
        self.conflict = ""
        self.ready = True
        self.login = False
        handler = patch("urllib.request.HTTPHandler.http_open", side_effect=self.web_api)
        handler.start()
        self.addCleanup(handler.stop)
        self.output = io.StringIO()
        capture = redirect_stdout(self.output)
        capture.__enter__()
        self.addCleanup(capture.__exit__, None, None, None)

    def web_api(self, req: urllib.request.Request) -> urllib.response.addinfourl:
        method, path = req.get_method(), req.selector
        self.assertEqual(req.host, "127.0.0.1:15174")
        self.assertEqual(req.get_header("Host"), HOST)
        self.assertEqual(req.get_header("Origin"), ORIGIN)
        body = json.loads(req.data) if req.data else {}
        self.calls.append((method, path, body))
        if method != "GET":
            self.assertEqual(req.get_header("X-csrf-token"), "signed" if self.login else "anon")
        protected = ((method != "GET" and path.startswith("/api/admin/")) or path.startswith("/api/submissions")
                     or path == "/api/admin/agent/config")
        self.assertEqual(req.get_header("X-expected-user-id"), OWNER if protected else None)
        if self.login:
            self.assertEqual(req.get_header("Cookie"), "SESSION=account")

        headers = Message()
        status = 200
        data: dict[str, Any] = {}
        if path == "/api/auth/csrf":
            data = {"token": "signed" if self.login else "anon"}
            if not self.login:
                headers["Set-Cookie"] = "SESSION=visitor; Path=/; HttpOnly"
        elif path == "/api/auth/login":
            self.assertEqual(req.get_header("Cookie"), "SESSION=visitor")
            self.assertEqual(body, {"username": "admin", "password": "example-password"})
            status = self.status
            self.login = status == 200
            headers["Set-Cookie"] = "SESSION=account; Path=/; HttpOnly"
            headers["Location"] = "http://example.invalid/forbidden"
            data = {"user": {"id": OWNER, "role": "ADMIN", "passwordChangeRequired": False}}
        elif path == "/api/auth/logout":
            status = 204
        elif path == "/api/submissions":
            self.assertEqual(req.get_header("Idempotency-key"), CORE_ID)
            self.assertIsNone(req.get_header("X-test-data-base"))
            status, data = 201, {"id": ID}
        elif path == "/api/submissions?scope=ALL":
            self.assertIsNone(req.get_header("Idempotency-key"))
            data = {"items": []}
        elif path == "/api/admin/agent/config":
            data = {"enabled": True}
        elif path == PROBLEMS:
            if self.conflict and body["slug"] == "a-plus-b":
                status, data = 409, {"code": self.conflict}
            else:
                status = 201
                data = {**body, "id": CORE_ID if body["codeMode"] == "CORE" else ID,
                        "visibility": "PRIVATE", "rowVersion": 0}
        elif path.endswith("/test-data"):
            if body["baseDigest"]:
                self.assertEqual(req.get_header("X-test-data-base"), body["baseDigest"])
                self.assertEqual(req.get_header("X-reuse-limits"), CORE_ID)
            data = {"digest": "b" * 64}
        elif path.endswith("/limits"):
            status = 204
        elif path.endswith("/publish-check"):
            data = {"ready": self.ready, "checks": [{"code": "ONLINE_JUDGE_NODE", "passed": self.ready}]}
        elif path.endswith("/publish"):
            self.assertTrue(self.ready)
            self.assertEqual(body, {"rowVersion": 4})
        elif method == "PATCH":
            data = {"rowVersion": 4}
        else:
            self.fail(f"未预期的请求 {method} {path}")
        content = b"" if status == 204 else json.dumps({"data": data} if status < 300 else data).encode()
        response = urllib.response.addinfourl(io.BytesIO(content), headers, req.full_url, status)
        response.msg = "test"
        return response

    def test_session_pins_identity_and_keeps_confirmations_local_to_one_request(self) -> None:
        with admin_session(ORIGIN, "example-password") as admin:
            self.assertEqual(admin.owner, OWNER)
            digest = "a" * 64
            admin.request("PATCH", f"{PROBLEMS}/{ID}/test-data", {"baseDigest": digest},
                          headers={"X-Test-Data-Base": digest, "X-Reuse-Limits": CORE_ID})
            submission = admin.request("POST", "/api/submissions", {"problemId": ID}, expected=201,
                                       headers={"Idempotency-Key": CORE_ID})
            self.assertEqual(submission["id"], ID)
            admin.request("GET", "/api/submissions?scope=ALL")
            admin.request("GET", "/api/admin/agent/config")
            for header in ("Host", "Origin", "X-Expected-User-Id", "x-csrf-token"):
                with self.assertRaises(ValueError):
                    admin.request("POST", "/api/submissions", headers={header: "other"})
            with self.assertRaises(ValueError):
                admin.request("GET", "@example.invalid/api/submissions")
        self.assertEqual(self.calls[-1][:2], ("POST", "/api/auth/logout"))

    def test_creates_two_private_problems_with_manual_limits(self) -> None:
        with patch("urllib.request.getproxies", side_effect=AssertionError("不应读取代理配置")):
            create_examples(ORIGIN, "example-password", False)
        self.assertEqual(self.calls[-1][:2], ("POST", "/api/auth/logout"))
        self.assertFalse(any("/publish" in path for _, path, _ in self.calls))
        for pid, slug in ((ID, "a-plus-b"), (CORE_ID, "core-a-plus-b")):
            path = f"{PROBLEMS}/{pid}"
            self.assertEqual([(m, p) for m, p, _ in self.calls if p.startswith(path)],
                             [("PATCH", path), ("PATCH", path + "/test-data"), ("PUT", path + "/limits")])
            details, data, limits = [b for _, p, b in self.calls if p.startswith(path)]
            self.assertEqual(details["slug"], slug)
            self.assertEqual(details["rowVersion"], 0)
            if pid == CORE_ID:
                self.assertIn("class Solution", details["starterCode"])
                self.assertIn('#include "solution.cpp"', details["judgeTemplate"])
            else:
                self.assertNotIn("judgeTemplate", details)
            self.assertIsNone(data["baseDigest"])
            self.assertGreater(len(data["testcases"]), 1)
            for case in data["testcases"]:
                self.assertEqual(sum(map(int, case["input"].split())), int(case["output"]))
            self.assertEqual(limits["testDataDigest"], "b" * 64)
            self.assertIsNone(limits["expectedCalibrationId"])
            self.assertEqual((limits["kind"], limits["languageId"]), ("BASE", "cpp"))

    def test_explicit_publish_skips_existing_slug_and_checks_new_problem(self) -> None:
        self.conflict = "SLUG_CONFLICT"
        create_examples(ORIGIN, "example-password", True)
        self.assertFalse(any(ID in path for _, path, _ in self.calls))
        self.assertEqual([(m, p) for m, p, _ in self.calls if "/publish" in p],
                         [("GET", f"{PROBLEMS}/{CORE_ID}/publish-check"), ("POST", f"{PROBLEMS}/{CORE_ID}/publish")])

    def test_failed_check_prevents_publish_and_closes_session(self) -> None:
        self.ready = False
        with self.assertRaisesRegex(RuntimeError, "ONLINE_JUDGE_NODE"):
            create_examples(ORIGIN, "example-password", True)
        self.assertEqual(sum(path.endswith("/limits") for _, path, _ in self.calls), 2)
        self.assertFalse(any(path.endswith("/publish") for _, path, _ in self.calls))
        self.assertEqual(self.calls[-1][1], "/api/auth/logout")

    def test_non_slug_conflict_aborts_and_closes_session(self) -> None:
        self.conflict = "SESSION_CHANGED"
        with self.assertRaisesRegex(RuntimeError, "409"):
            create_examples(ORIGIN, "example-password", False)
        self.assertEqual(self.calls[-1][1], "/api/auth/logout")
        self.assertEqual(sum(path == PROBLEMS for _, path, _ in self.calls), 1)

    def test_redirect_and_failed_login_do_not_forward_credentials(self) -> None:
        for status in (302, 401):
            self.status = status
            self.calls.clear()
            with self.assertRaisesRegex(RuntimeError, str(status)) as error:
                create_examples(ORIGIN, "example-password", False)
            self.assertEqual(len(self.calls), 2)
            self.assertNotIn("example-password", self.output.getvalue() + str(error.exception))

    def test_rejects_non_workspace_origin_before_any_request(self) -> None:
        for origin in ("https://example.org", ORIGIN + "/extra", ORIGIN + "@example.org", ORIGIN + "0"):
            with self.assertRaises(ValueError):
                create_examples(origin, "example-password", False)
        self.assertFalse(self.calls)
