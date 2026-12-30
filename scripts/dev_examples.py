#!/usr/bin/env python3
"""通过当前工作区的管理 API 创建 A+B 的 ACM 和 CORE 示例。"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from uuid import UUID

PROBLEMS = "/api/admin/problems"
EXAMPLES = (("a-plus-b", "A+B Problem", "ACM"), ("core-a-plus-b", "A+B（核心代码）", "CORE"))
CORE_STARTER = """class Solution {
public:
    int add(int a, int b) {

    }
};
"""
CORE_DRIVER = """#include "solution.cpp"

int main() {
    int a, b;
    cin >> a >> b;
    cout << Solution().add(a, b) << "\\n";
}
"""
ACM_STARTER = """#include <iostream>
using namespace std;

int main() {

    return 0;
}
"""


def problem_body(row: dict[str, Any], slug: str, title: str, statement: str,
                 output_desc: str, starter_code: str = "", **changes: Any) -> dict[str, Any]:
    return {
        "slug": slug, "title": title, "statementMarkdown": statement, "inputDescriptionMarkdown": "两个整数。",
        "outputDescriptionMarkdown": output_desc, "constraintsMarkdown": None, "hintMarkdown": None,
        "difficulty": "EASY", "tags": [], "samples": [{"ordinal": 1, "input": "1 2", "output": "3", "explanationMarkdown": None}],
        "starterCode": starter_code, "rowVersion": row["rowVersion"], **changes,
    }


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


class _ProblemExists(Exception):
    """只跳过创建时明确的 slug 冲突，其他冲突都要中止。"""


class Admin:
    def __init__(self, origin: str) -> None:
        match = re.fullmatch(r"http://(cherry-dev-[0-9a-f]{10}\.localhost:([1-9][0-9]{3,4}))", origin)
        if not match or not 1024 <= int(match[2]) <= 65535:
            raise ValueError("示例仅可在本工作区的开发地址创建")
        self.base = f"http://127.0.0.1:{match[2]}"
        self.headers = {"Host": match[1], "Origin": origin}
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(), _NoRedirect())
        self.owner = ""
        self.csrf = ""

    def request(self, method: str, path: str, body: dict[str, Any] | None = None,
                expected: int = 200, headers: dict[str, str] | None = None) -> dict[str, Any]:
        if not path.startswith("/api/"):
            raise ValueError("仅允许访问工作区的 Web API")
        if headers and headers.keys() - {"Idempotency-Key", "X-Test-Data-Base", "X-Reuse-Limits"}:
            raise ValueError("仅允许补充幂等键与测试数据确认头")
        request_headers = {**self.headers, **(headers or {})}
        if method != "GET":
            self.csrf = self.csrf or self.request("GET", "/api/auth/csrf")["token"]
            request_headers.update({"X-CSRF-Token": self.csrf, "Content-Type": "application/json"})
        if ((method != "GET" and path.startswith("/api/admin/"))
                or path.startswith(("/api/submissions", "/api/admin/agent/", "/api/admin/files/"))):
            request_headers["X-Expected-User-Id"] = self.owner
        payload = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, payload, request_headers, method=method)
        try:
            with self.opener.open(req, timeout=30) as response:
                if response.status != expected:
                    raise RuntimeError(f"{method} {path} 预期 HTTP {expected}，收到 {response.status}")
                return {} if expected == 204 else json.load(response)["data"]
        except urllib.error.HTTPError as error:
            with error:
                if method == "POST" and path == PROBLEMS and error.code == 409:
                    if json.load(error).get("code") == "SLUG_CONFLICT":
                        raise _ProblemExists from None
                raise RuntimeError(f"{method} {path} 请求失败，HTTP {error.code}") from None

    def create(self, slug: str, title: str, mode: str) -> tuple[str, int] | None:
        try:
            draft = self.request("POST", PROBLEMS, {
                "slug": slug, "title": title, "difficulty": "EASY", "codeMode": mode, "languageId": "cpp",
            }, expected=201)
        except _ProblemExists:
            print(f"{slug} 已存在，保留原题和可见性")
            return None
        if draft["visibility"] != "PRIVATE" or draft["slug"] != slug or draft["codeMode"] != mode:
            raise RuntimeError(f"{slug} 未返回预期私有题，已停止写入")
        path = f"{PROBLEMS}/{UUID(draft['id'])}"
        core = mode == "CORE"
        details = problem_body(
            draft, slug, title, "实现 `Solution::add`，返回两个整数之和。" if core else "计算两个整数之和。",
            "平台会输出 `add` 的返回值。" if core else "输出它们的和。",
            CORE_STARTER if core else ACM_STARTER,
            inputDescriptionMarkdown="平台会读入两个整数并调用 `add(a, b)`。" if core else "输入两个整数。",
            constraintsMarkdown="两个整数及其和均在 32 位有符号整数范围内。", tags=["入门"])
        if core:
            details["judgeTemplate"] = CORE_DRIVER
        updated = self.request("PATCH", path, details)
        data = self.request("PATCH", path + "/test-data", {
            "baseDigest": None, "testcases": [
                {"name": str(i), "input": f"{a} {b}\n", "output": f"{a + b}\n"}
                for i, (a, b) in enumerate(((1, 2), (-4, -6), (12, -12)), 1)
            ],
        })
        self.request("PUT", path + "/limits", {
            "languageId": "cpp", "kind": "BASE", "cpuNs": 1_000_000_000, "memoryBytes": 256 << 20,
            "clockNs": None, "testDataDigest": data["digest"], "expectedCalibrationId": None,
        }, expected=204)
        print(f"{slug} 已创建为私有题")
        return path, updated["rowVersion"]

    def publish(self, slug: str, path: str, version: int) -> None:
        check = self.request("GET", path + "/publish-check")
        if check["ready"] is not True:
            failed = "、".join(item["code"] for item in check["checks"] if not item["passed"])
            raise RuntimeError(f"{slug} 公开检查未通过，保留私有题。请在后台核对 {failed}")
        # 不跟随其他管理员的并发编辑更新行版本。
        self.request("POST", path + "/publish", {"rowVersion": version})
        print(f"{slug} 已公开")


@contextmanager
def admin_session(origin: str, password: str) -> Iterator[Admin]:
    admin = Admin(origin)
    session = admin.request("POST", "/api/auth/login", {"username": "admin", "password": password})
    admin.csrf = ""  # 登录会更换会话，首个写操作重新取令牌。
    try:
        user = session["user"]
        if user["role"] != "ADMIN" or user["passwordChangeRequired"]:
            raise RuntimeError("请确认 admin 管理权限并在页面完成密码设置")
        admin.owner = str(UUID(user["id"]))
        yield admin
    finally:
        admin.request("POST", "/api/auth/logout", expected=204)


def create_examples(origin: str, password: str, publish: bool) -> None:
    with admin_session(origin, password) as admin:
        pending = []
        for slug, title, mode in EXAMPLES:
            draft = admin.create(slug, title, mode)
            if publish and draft is not None:
                pending.append((slug, *draft))
        for slug, path, version in pending:
            admin.publish(slug, path, version)
