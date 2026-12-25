#!/usr/bin/env python3
"""用一次性单体栈回归公开题、真实判题、出题和任务故障恢复。"""

from __future__ import annotations

import argparse
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable, Sequence
from uuid import UUID

from dev import Development, write_cases
from dev_examples import PROBLEMS, Admin, admin_session, problem_body

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "deploy/app"))
from restore_drill import SOURCE, isolated, require

CUSTOM_RUN_TIMEOUT_NS = 210_000_000_000


def zip_of(cases: Sequence[tuple[str, bytes, bytes]]) -> bytes:
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
        items = [("测试数据/", b""), *((f"测试数据/{n}.{e}", c) for n, i, o in cases for e, c in (("in", i), ("out", o))), ("__MACOSX/._data", b"\xff")]
        for name, content in items:
            archive.writestr(name, content)
    return data.getvalue()


def authoring(admin: Admin) -> None:
    problem = admin.request("POST", PROBLEMS, {"slug": "drill-build", "title": "A+B 生成答案",
                            "difficulty": "EASY", "codeMode": "ACM", "languageId": "cpp"}, 201)
    path = f"{PROBLEMS}/{UUID(problem['id'])}/authoring/jobs"
    require(admin.request("GET", path)["capabilities"]["build"], "执行器未开启")
    plan = {"mode": "ANSWERS_ONLY", "languageId": "cpp", "referenceSource": SOURCE,
            "limits": {"cpuNs": 1_000_000_000, "clockNs": 10_000_000_000, "memoryBytes": 256 << 20},
            "cases": [{"name": "one", "input": "23 19\n"}, {"name": "two", "input": "-9 6\n"}]}
    body = {"kind": "BUILD", "rowVersion": problem["rowVersion"], "input": plan}
    job = admin.request("POST", path, body, 202)["job"]
    path += "/" + str(UUID(job["id"]))
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        detail = admin.request("GET", path)
        if detail["job"]["status"] not in ("QUEUED", "RUNNING"):
            break
        time.sleep(0.5)
    else:
        raise TimeoutError("生成答案超时")
    require(detail["job"]["status"] == "SUCCEEDED", f"构建器未完成，错误码 {detail.get('errorCode')}")
    digest = detail["buildResult"]["testDataDigest"]
    require(not detail.get("appliedTestDataDigest"), "未确认就应用了候选")
    for index, expected in enumerate(("42\n", "-3\n"), 1):
        case = admin.request("GET", f"{path}/candidate?testDataDigest={digest}&ordinal={index}")
        require(case["input"] == plan["cases"][index-1]["input"] and case["output"] == expected, "标程生成结果有误")
    apply = {"rowVersion": problem["rowVersion"], "testDataDigest": digest, "mode": "REPLACE"}
    applied = admin.request("POST", path + "/apply", apply)
    require(applied["digest"] == digest and applied["testcaseCount"] == 2, "候选未按审核结果应用")
    print("✓ 真实 problem-build 生成两份答案，逐份核对原文并显式应用", flush=True)


def exercise(stack: Development) -> None:
    name, origin = stack.config["COMPOSE_PROJECT_NAME"], stack.config["DEV_ORIGIN"]
    password = (stack.home / "admin-password").read_text().strip()
    client = Admin(origin)
    base, opener = client.base, client.opener
    csrf, owner = None, None
    sql, dc = stack.sql, stack.compose

    def wait(check: Callable[[], Any], description: str, seconds: int = 60) -> Any:
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            try:
                if result := check():
                    return result
            except (OSError, urllib.error.URLError, subprocess.CalledProcessError, AssertionError):
                pass
            time.sleep(0.5)
        raise RuntimeError("timed out: " + description)

    def wait_nodes(count: int, description: str) -> None:
        query = "SELECT COUNT(*) FROM cherry_server.judge_node WHERE lease_expires_at>UTC_TIMESTAMP(6)"
        wait(lambda: sql(query) == str(count), description)

    def broker(command: str) -> None:
        dc("exec", "-T", "rabbit", "rabbitmqctl", command)
        if command == "start_app":
            stack.wait_subscriptions()

    def local_post(url: str, payload: bytes, auth: str = "") -> tuple[int, Any]:
        result = dc("exec", "-T", "server", "curl", "-sS", "--max-time", "30", "-w", "%{http_code}",
                    "-H", "Content-Type: application/json", "-H", "Authorization: " + auth,
                    "--data-binary", "@-", url, data=payload.decode(), capture=True)
        return int(result[-3:]), json.loads(result[:-3])

    def restart(*, accepting: bool) -> None:
        dc("stop", "web", "judge", "server")
        compose = stack.root / stack.overlay
        original = (ROOT / stack.overlay).read_text()
        marker = "      CHERRY_SERVER_TASKS_ENABLED:"
        require(original.count(marker) == 1, "找不到单体任务配置")
        compose.write_text(original if accepting else original.replace(
            marker, '      CHERRY_SUBMISSION_ACCEPTING: "false"\n' + marker))
        stack.start()

    def request(path: str, method: str = "GET", body: Any = None, content_type: str = "application/json", expect: int = 200, extra_headers: dict[str, str] | None = None) -> Any:
        nonlocal csrf
        headers = dict(client.headers)
        if method != "GET":
            csrf = csrf or request("/api/auth/csrf")["token"]
            headers.update({"X-CSRF-Token": csrf, "Content-Type": content_type})
            if path.startswith("/api/admin/"):
                headers["X-Expected-User-Id"] = owner or ""
        if path.startswith(("/api/submissions", "/api/submission-requests")):
            headers["X-Expected-User-Id"] = owner or ""
        if extra_headers:
            headers.update(extra_headers)
        payload = body if isinstance(body, bytes) else None if body is None else json.dumps(body).encode()
        try:
            with opener.open(urllib.request.Request(base + path, payload, headers, method=method),
                             timeout=CUSTOM_RUN_TIMEOUT_NS / 1e9 if path == "/api/custom-runs" else 120) as resp:
                status, content = resp.status, resp.read()
        except urllib.error.HTTPError as err:
            with err:
                status, content = err.code, err.read()
        if status != expect:
            # 账号、题面和测试数据接口的实际响应可能包含凭据或隐藏数据。
            raise AssertionError(f"{method} {path.split('?')[0]}: expected {expect}, got {status}")
        result = json.loads(content) if content else None
        return result.get("data", result) if result else None

    def login_with_new_password(username: str, initial_password: str, new_password: str) -> str:
        nonlocal csrf
        request("/api/auth/login", "POST", {"username": username, "password": initial_password})
        csrf = None
        request("/api/auth/password/change", "POST", {"currentPassword": initial_password, "newPassword": new_password}, expect=204)
        csrf = None
        uid = request("/api/auth/login", "POST", {"username": username, "password": new_password})["user"]["id"]
        csrf = None
        return uid

    def put_test_data(pid: str, cases: Sequence[tuple[str, bytes, bytes]], *,
                      confirmation: dict[str, str] | None = None, expect: int = 200) -> dict[str, Any]:
        b = f"e2e-{uuid.uuid4().hex}"
        upload = f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="finder.zip"\r\nContent-Type: application/zip\r\n\r\n'.encode() + zip_of(cases) + f"\r\n--{b}--\r\n".encode()
        res = request(f"/api/admin/problems/{pid}/test-data", "PUT", upload, f"multipart/form-data; boundary={b}", expect, confirmation)
        return res

    def submit(pid: str, code: str, language: str = "cpp", key: str | None = None, expect: int = 201, expected_owner: str | None = None) -> tuple[str, Any]:
        idem = key or str(uuid.uuid4())
        return idem, request("/api/submissions", "POST", {"problemId": pid, "languageId": language, "source": code},
                             expect=expect, extra_headers={"Idempotency-Key": idem, "X-Expected-User-Id": expected_owner or owner or ""})

    def custom_run(pid: str, language: str, code: str, input_text: str) -> dict[str, Any]:
        return request("/api/custom-runs", "POST", {"problemId": pid, "languageId": language, "source": code, "inputText": input_text},
                       extra_headers={"X-Expected-User-Id": owner or ""})

    def frozen_input(sid: str) -> tuple[str, dict[str, Any]]:
        raw_hex = sql(f"SELECT HEX(CAST(payload AS CHAR)) FROM cherry_server.judge_input WHERE submission_id='{sid}'")
        return raw_hex, json.loads(bytes.fromhex(raw_hex).decode())

    def attempts(sid: str) -> list[str]:
        return sql(f"""
            SELECT CONCAT_WS('/', a.status, a.error_code, a.node_id)
            FROM cherry_server.judge_attempt a JOIN cherry_server.judge_task t ON t.id=a.task_id
            WHERE t.submission_id='{uuid.UUID(sid)}' ORDER BY a.attempt_no
        """).splitlines()

    def finished(sid: str, verdict: str, seconds: int = 90) -> dict[str, Any]:
        res = wait(lambda: r if (r := request(f"/api/submissions/{sid}"))["status"] == "DONE" else None, f"submission {sid}", seconds)
        assert res["verdict"] == verdict, (sid, res["verdict"], verdict)
        assert not {"testcaseResults", "output", "diff", "source", "completeSource", "testDataDigest", "testDataLocation"}.intersection(res)
        if verdict not in {"CE", "SE"}:
            assert "message" not in res
        print("Formal result:", sid, verdict, flush=True)
        return res

    def submit_verdict(pid: str, code: str, verdict: str, language: str = "cpp", seconds: int = 90) -> dict[str, Any]:
        return finished(submit(pid, code, language)[1]["id"], verdict, seconds)

    def check_code(path: str, code: str) -> dict[str, Any]:
        return next(c for c in request(f"{path}/publish-check")["checks"] if c["code"] == code)

    def set_languages(path: str, languages: list[dict[str, Any]]) -> dict[str, Any]:
        return request(f"{path}/languages", "PUT", {"rowVersion": request(path)["rowVersion"], "allowedLanguages": languages})

    def calibrate(path: str, lang: str, src: str, cpu: int, mem: int, kind: str | None = None, expect: int = 200) -> dict[str, Any]:
        body: dict[str, Any] = {"languageId": lang, "cpuNs": cpu, "memoryBytes": mem, "clockNs": None, "referenceSource": src}
        if kind:
            body["kind"] = kind
        return request(f"{path}/calibration", "POST", body, expect=expect)

    for auth in ("", "Bearer wrong-control"):
        status, data = local_post("http://127.0.0.1:8080/internal/judge-nodes/v1/register", b"{}", auth)
        assert status == 401 and data["code"] == "NODE_UNAUTHORIZED"

    owner = request("/api/auth/login", "POST", {"username": "admin", "password": password})["user"]["id"]
    csrf = None
    changed = request("/api/admin/users", "POST", {"username": "e2euser"}, expect=409,
                      extra_headers={"X-Expected-User-Id": "00000000-0000-4000-8000-000000000001"})
    assert changed["code"] == "SESSION_CHANGED"
    other = request("/api/admin/users", "POST", {"username": "e2euser"}, expect=201)

    # ACM 题目：上传测试数据 → 协议目录 → 地址标定 → 公开
    problem = request("/api/admin/problems", "POST", {"slug": "e2e-plus", "title": "E2E 加法校验", "difficulty": "EASY", "codeMode": "ACM", "languageId": "cpp"}, expect=201)
    pid, problem_path = problem["id"], f"/api/admin/problems/{problem['id']}"
    assert "versions" not in problem and problem["testData"] is None and problem["visibility"] == "PRIVATE"
    acm_body = lambda row, title="E2E 加法校验": problem_body(row, "e2e-plus", title, "给定两个整数，输出它们的和。", "一个整数。")
    request(problem_path, "PATCH", acm_body(problem))
    source = '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}'

    # 同样的 1 秒 CPU，整题预算从 173 秒升至 184 秒。节点离线时也须先拒绝超限设置。
    cases = [(str(i), b"1 2\n", b"3\n") for i in range(1, 15)]
    limits = {"languageId": "cpp", "kind": "BASE", "cpuNs": 1000000000, "memoryBytes": 268435456,
              "clockNs": None, "expectedCalibrationId": None}
    first_upload = {"X-Test-Data-Base": "NONE"}
    assert put_test_data(pid, cases, expect=400)["code"] == "VALIDATION_FAILED"
    too_many = put_test_data(pid, cases, confirmation=first_upload)
    incomplete = {"languageId": "cpp", "cpuNs": limits["cpuNs"], "memoryBytes": limits["memoryBytes"], "referenceSource": source}
    assert request(f"{problem_path}/calibration", "POST", incomplete, expect=400)["code"] == "MALFORMED_REQUEST"
    rejected = request(f"{problem_path}/limits", "PUT", {**limits, "testDataDigest": too_many["digest"]}, expect=422)
    assert rejected["code"] == "JUDGING_VALIDATION_FAILED"
    assert calibrate(problem_path, "cpp", source, 1000000000, 268435456, expect=422)["code"] == rejected["code"]
    assert request(f"{problem_path}/limits")["languages"][0]["limitSource"] is None
    assert put_test_data(pid, cases[:-1], confirmation=first_upload, expect=409)["code"] == "TEST_DATA_CHANGED"
    previous = {"X-Test-Data-Base": too_many["digest"]}
    within_budget = put_test_data(pid, cases[:-1], confirmation=previous)
    request(f"{problem_path}/limits", "PUT", {**limits, "testDataDigest": within_budget["digest"]}, expect=204)
    assert check_code(problem_path, "CALIBRATION")["passed"]
    print("C++ formal budget with 13 and 14 cases: PASS.", flush=True)

    assert put_test_data(pid, cases, confirmation=previous, expect=409)["code"] == "TEST_DATA_CHANGED"
    asset = put_test_data(pid, [("1", b"1 2\n", b"3\n")], confirmation={"X-Test-Data-Base": within_budget["digest"]})
    assert asset["testcaseCount"] == 1 and len(asset["digest"]) == 64 and "location" not in asset and request(problem_path)["testData"]["digest"] == asset["digest"]
    directory = Path(sql(f"SELECT test_data_location FROM cherry_server.problem WHERE id=UUID_TO_BIN('{uuid.UUID(pid)}')"))
    assert directory.is_relative_to("/assets/.store/published")
    dc("exec", "-T", "server", "sh", "-ec", 'test -f "$1/testdata.json" && test -f "$1/1.in"', "verify", str(directory))
    assert not check_code(problem_path, "ONLINE_JUDGE_NODE")["passed"]
    assert calibrate(problem_path, "cpp", source, 1000000000, 268435456, expect=503)["code"] == "NO_ONLINE_JUDGE_NODE"
    dc("up", "-d", "--no-build", "--wait", "judge")
    wait_nodes(1, "node registration")
    print("Real Compose node registered.", flush=True)
    calibrated = calibrate(problem_path, "cpp", source, 1000000000, 268435456)
    assert calibrated["status"] == "VALID" and calibrated["testDataDigest"] == asset["digest"] and request(f"{problem_path}/publish-check")["ready"]
    print("Upload → protocol directory → address-based C++ calibration: PASS.", flush=True)
    published = request(f"{problem_path}/publish", "POST", {"rowVersion": request(problem_path)["rowVersion"]})
    assert published["visibility"] == "PUBLIC" and published["publishedAt"]
    public = request("/api/problems/e2e-plus")
    assert public["problemId"] == pid and "problemVersionId" not in public

    # 正式提交、幂等回放与 AC/WA/CE/TLE
    first_key, first = submit(pid, source)
    finished(first["id"], "AC")
    assert submit(pid, source, key=first_key, expect=200)[1]["id"] == first["id"]
    assert request(f"/api/submission-requests/{first_key}")["id"] == first["id"]
    submit(pid, source + "\n// changed", key=first_key, expect=409)
    for verdict, code in (
        ("WA", source.replace("a+b", "a-b")), ("CE", "int main( {"),
        ("TLE", "int main(){volatile unsigned long long x=0;while(true){x=x+1;}}"),
        ("WA", "#include <iostream>\n#include <string>\nint main(){std::string s;std::getline(std::cin,s);std::cout<<s;}"),
    ):
        submit_verdict(pid, code, verdict)
    print("AC/WA/CE/TLE and hidden-input echo projection: PASS.", flush=True)

    # 暂停 broker 后提交，再强制重启单体。只能通过未确认的 Outbox 记录恢复。
    broker("stop_app")
    _, pending = submit(pid, source)
    sid = str(UUID(pending["id"]))
    event = ("SELECT HEX(event_id) FROM cherry_server.task_outbox o "
             "JOIN cherry_server.judge_task t ON UUID_TO_BIN(t.id)=o.task_id "
             f"WHERE t.submission_id='{sid}' AND o.kind='JUDGE'")
    event_id = sql(event + " AND published_at IS NULL AND settled_at IS NULL")
    assert len(event_id) == 32 and request(f"/api/submissions/{sid}")["status"] == "PENDING"
    dc("stop", "web", "judge")
    dc("kill", "-s", "KILL", "server")
    # 让节点先可用，单独验证原事件重投。节点缺席时的有界重试在下一段验证。
    dc("up", "-d", "--wait", "server")
    dc("up", "-d", "--wait", "--no-build", "judge", "web")
    stack.wait_ready()
    broker("start_app")
    finished(sid, "AC")
    settled = sql(event + " AND settled_at IS NOT NULL")
    assert settled == event_id, (event_id, settled, attempts(sid))
    assert attempts(sid) == [f"COMPLETED/{name}"]
    print("✓ 单体重启补发未确认事件，同一提交只完成一次。", flush=True)

    broker("stop_app")
    _, node_val = submit(pid, source)
    dc("stop", "judge")
    wait_nodes(0, "node lease expired")
    broker("start_app")
    finished(node_val["id"], "SE")
    offline = attempts(node_val["id"])
    assert offline == ["FAILED/NO_MATCHING_JUDGE_NODE"] * 3, offline
    dc("start", "judge")
    wait_nodes(1, "node recovered")
    assert request(f"{problem_path}/publish-check")["ready"]
    submit_verdict(pid, source, "AC")
    print("✓ 节点离线时三次尝试均因 NO_MATCHING_JUDGE_NODE 失败，最终为 SE，恢复后新提交为 AC。", flush=True)

    # 给慢速 runner 留出观测窗口；首次尝试已分配节点后才结束进程。
    _, crash_val = submit(pid, "#include <unistd.h>\nint main(){sleep(3);volatile unsigned long long x=0;while(true){x=x+1;}}")
    crash_id = crash_val["id"]
    wait(lambda: attempts(crash_id) == [f"RUNNING/{name}"], "等待首次判题分配节点")
    dc("kill", "-s", "KILL", "server")
    dc("stop", "web", "judge")
    stack.start()
    finished(crash_id, "TLE", 120)
    recovered = attempts(crash_id)
    assert recovered == [f"ABANDONED/LEASE_EXPIRED/{name}", f"COMPLETED/{name}"], recovered
    print("✓ 判题进程中断后旧租约过期，后继进程接管并返回 TLE。", flush=True)

    # 发布期间冻结旧提交。两次切换后再让队列消费，逐次核对实际判题指纹。
    digest_of = lambda sid: sql(f"SELECT a.test_data_digest FROM cherry_server.judge_attempt a JOIN cherry_server.judge_task t ON t.id=a.task_id WHERE t.submission_id='{sid}' AND a.status='COMPLETED' ORDER BY a.attempt_no DESC LIMIT 1")
    assert digest_of(first["id"]) == asset["digest"]
    first_frozen, first_input = frozen_input(first["id"])
    assert first_input["testDataDigest"] == asset["digest"]
    files = [("1", b"1 2\n", b"3\n"), ("2", b"5 7\n", b"12\n")]
    confirmation = {"X-Test-Data-Base": asset["digest"], "X-Reuse-Limits": calibrated["id"]}
    assert put_test_data(pid, files, expect=409)["code"] == "TEST_DATA_CHANGED"
    stale = {**confirmation, "X-Reuse-Limits": str(uuid.uuid4())}
    assert put_test_data(pid, files, confirmation=stale, expect=409)["code"] == "JUDGING_STATE_CONFLICT"
    assert request(problem_path)["testData"]["digest"] == asset["digest"]
    assert request(f"{problem_path}/limits")["languages"][0]["calibrationId"] == calibrated["id"]
    cpp_only = [{"id": "cpp", "starterCode": request(problem_path)["allowedLanguages"][0]["starterCode"], "judgeTemplate": None}]
    c_acm = {"id": "c", "starterCode": "int main(void) { return 0; }", "judgeTemplate": None}
    set_languages(problem_path, [*cpp_only, c_acm])
    broker("stop_app")
    _, old_pending = submit(pid, source)
    assert request(f"/api/submissions/{old_pending['id']}")["status"] == "PENDING"
    uploaded = put_test_data(pid, files, confirmation=confirmation)
    copied, derived = request(f"{problem_path}/limits")["languages"]
    assert derived["limitSource"] == "DERIVED" and derived["calibrationId"] == copied["calibrationId"]
    assert copied["method"] == "MANUAL" and copied["calibrationId"] != calibrated["id"]
    assert (copied["cpuNs"], copied["memoryBytes"]) == (1000000000, 268435456)
    assert request(f"{problem_path}/publish-check")["ready"]
    _, zip_pending = submit(pid, source)
    request(f"{problem_path}/limits", "PUT", {
        "languageId": "c", "kind": "OVERRIDE", "cpuNs": 2000000000, "memoryBytes": 134217728, "clockNs": None,
        "testDataDigest": uploaded["digest"], "expectedCalibrationId": copied["calibrationId"]}, expect=204)
    override = request(f"{problem_path}/limits")["languages"][1]
    edit = {"baseDigest": uploaded["digest"], "testcases": [
        {"name": "1", "sourceName": "1"}, {"name": "2", "input": "100 -7\n", "output": "93\n"}]}
    assert request(f"{problem_path}/test-data", "PATCH", edit, expect=409)["code"] == "TEST_DATA_CHANGED"
    review = {"X-Test-Data-Base": uploaded["digest"], "X-Reuse-Limits": copied["calibrationId"]}
    assert request(f"{problem_path}/test-data", "PATCH", edit, expect=409, extra_headers=review)["code"] == "JUDGING_STATE_CONFLICT"
    review["X-Reuse-Limits"] += "," + override["calibrationId"]
    second = request(f"{problem_path}/test-data", "PATCH", edit, extra_headers=review)
    assert second["digest"] != uploaded["digest"] and request(f"{problem_path}/publish-check")["ready"]
    assert put_test_data(pid, files, confirmation=confirmation, expect=409)["code"] == "TEST_DATA_CHANGED"
    new_base, new_override = request(f"{problem_path}/limits")["languages"]
    assert new_base["calibrationId"] != copied["calibrationId"] and new_override["calibrationId"] != override["calibrationId"]
    assert new_override["limitSource"] == "OVERRIDE" and new_override["cpuNs"] == 2000000000
    request(f"{problem_path}/calibration/overrides/c?calibrationId={new_override['calibrationId']}&testDataDigest={second['digest']}",
            "DELETE", expect=204)
    assert request(f"{problem_path}/limits")["languages"][1]["limitSource"] == "DERIVED"
    set_languages(problem_path, cpp_only)
    broker("start_app")
    for pending, pinned in ((old_pending, asset), (zip_pending, uploaded)):
        assert frozen_input(pending["id"])[1]["testDataDigest"] == pinned["digest"]
        assert finished(pending["id"], "AC")["testcaseCount"] == pinned["testcaseCount"]
        assert digest_of(pending["id"]) == pinned["digest"]
    assert second["testcaseCount"] == 2 and second["digest"] != asset["digest"]
    assert sql(f"SELECT test_data_location FROM cherry_server.problem WHERE id=UUID_TO_BIN('{uuid.UUID(pid)}')") != str(directory)
    retained_req = {"submissionId": str(uuid.uuid4()), "problemId": pid, "mode": "submit", "languageId": "cpp",
                    "source": source, "testDataLocation": str(directory), "limits": {"cpuNs": 1000000000, "memoryBytes": 268435456}}
    status, retained = local_post("http://127.0.0.1:5051/judge", json.dumps(retained_req).encode())
    assert status == 200
    assert retained["verdict"] == "AC" and retained["testDataDigest"] == asset["digest"]
    done = submit_verdict(pid, source, "AC")
    assert done["testcaseCount"] == 2 and done["passedTestcaseCount"] == 2 and digest_of(done["id"]) == second["digest"]
    recalibrated = calibrate(problem_path, "cpp", source, 1000000000, 268435456)
    assert recalibrated["status"] == "VALID" and recalibrated["testDataDigest"] == second["digest"]
    assert first_frozen == frozen_input(first["id"])[0] and digest_of(first["id"]) == asset["digest"]
    print("Confirmed ZIP and online edits stay ready, queued submissions use their original data: PASS.", flush=True)

    # 公开修改立即生效；取消公开拦提交，重新公开恢复
    request(problem_path, "PATCH", acm_body(request(problem_path), "E2E 加法校验（已修改）"))
    assert request("/api/problems/e2e-plus")["title"] == "E2E 加法校验（已修改）"
    unpublished = request(f"{problem_path}/unpublish", "POST", {"rowVersion": request(problem_path)["rowVersion"]})
    assert unpublished["visibility"] == "PRIVATE" and submit(pid, source, expect=404)[1]["code"] == "PROBLEM_NOT_AVAILABLE"
    request(f"{problem_path}/publish", "POST", {"rowVersion": unpublished["rowVersion"]})
    submit_verdict(pid, source, "AC")
    print("Public edit takes effect immediately; unpublish blocks and republish restores: PASS.", flush=True)
    current_calibration = recalibrated

    # CORE 题目：前缀 + 驱动分离、编辑器行号换算、金丝雀防泄露、驱动修改提示重标定
    canary = f"driver-canary-{uuid.uuid4().hex}"
    driver = f'#include "solution.cpp"\n// {canary}\nint main() {{\n    long long a, b;\n    cin >> a >> b;\n    cout << Solution().add(a, b) << "\\n";\n}}\n'
    starter = "class Solution {\npublic:\n    long long add(long long a, long long b) {\n    }\n};\n"
    core_body = lambda row, **ch: problem_body(row, "e2e-core", "E2E 核心代码加法", "实现 add，返回两数之和。", "它们的和。", starter, **ch)
    core = request("/api/admin/problems", "POST", {"slug": "e2e-core", "title": "E2E 核心代码加法", "difficulty": "EASY", "codeMode": "CORE", "languageId": "cpp"}, expect=201)
    cid, core_path = core["id"], f"/api/admin/problems/{core['id']}"
    assert core["codeMode"] == "CORE" and core["allowedLanguages"][0]["judgeTemplate"] is None
    core = request(core_path, "PATCH", core_body(core))
    put_test_data(cid, [("1", b"1 2\n", b"3\n"), ("2", b"-4 -6\n", b"-10\n")], confirmation=first_upload)
    lang_chk = check_code(core_path, "LANGUAGE")
    assert not lang_chk["passed"] and "驱动代码" in lang_chk["message"]
    core = request(core_path, "PATCH", core_body(core, judgeTemplate=driver))
    assert core["allowedLanguages"][0]["judgeTemplate"] == driver
    reference = "class Solution {\npublic:\n    long long add(long long a, long long b) { return a + b; }\n};\n"
    core_calibrated = calibrate(core_path, "cpp", reference, 1000000000, 268435456)
    assert core_calibrated["status"] == "VALID" and request(f"{core_path}/publish-check")["ready"]
    request(f"{core_path}/publish", "POST", {"rowVersion": request(core_path)["rowVersion"]})
    public_core = request("/api/problems/e2e-core")
    assert public_core["codeMode"] == "CORE" and canary not in json.dumps(public_core) and "judgeTemplate" not in json.dumps(public_core)
    core_ac = submit_verdict(cid, reference, "AC")
    submit_verdict(cid, reference.replace("a + b", "a - b"), "WA")
    core_ce = submit_verdict(cid, "class Solution {\npublic:\n    long long add(long long a, long long b) {\n        return a + missing_value;\n    }\n};\n", "CE")
    assert "solution.cpp:4:" in core_ce["message"] and "solution.cpp:6:" not in core_ce["message"] and "/" not in core_ce["message"].split("\n")[0]
    assert "Main.cpp:6:" in submit_verdict(cid, "class Solution {\npublic:\n    long long add(long long a) { return a; }\n};\n", "CE")["message"]
    _, frozen = frozen_input(core_ac["id"])
    assert frozen["completeSource"] == driver and frozen["solutionPrefixLineCount"] == 2
    assert frozen["solutionSource"].startswith("#include <bits/stdc++.h>\n") and frozen["solutionSource"].endswith(reference)
    assert request(f"/api/submissions/{core_ac['id']}/source", extra_headers={"X-Expected-User-Id": owner})["source"] == reference
    rt = custom_run(cid, "cpp", "class Solution {\npublic:\n    long long add(long long a, long long b) {\n        assert(a == 999999);\n        return a + b;\n    }\n};\n", "1 2\n")
    assert rt["status"] == "RUNTIME_ERROR" and "solution.cpp:4" in rt["stderr"]["text"] and "solution.cpp:6" not in rt["stderr"]["text"]
    # 两份合法源码各自未超限，转义后合计超过 2 MiB。自测和正式判题都要能送达节点。
    large_driver = driver + '/*' + '"' * (900 * 1024) + '*/\n'
    padding = '/*' + '"' * (192 * 1024) + '*/\n'
    large_solution = reference + padding
    large_edit = core_body(request(core_path), judgeTemplate=large_driver, starterCode=starter + padding)
    assert len(json.dumps(large_edit).encode()) > 2 << 20
    request(core_path, "PATCH", large_edit)
    diagnostic = large_solution.replace('return a + b;', r'cerr << "solution.cpp:1\n"; return a + b;')
    trial = custom_run(cid, "cpp", diagnostic, "1 2\n")
    assert trial["status"] == "COMPLETED" and trial["stdout"]["text"] == "3\n"
    assert trial["stderr"] == {"text": "[预置代码]:1\n", "capturedBytes": len(b"solution.cpp:1\n"), "truncated": False}
    submit_verdict(cid, large_solution, "AC")
    print("CORE escaped sources over 2 MiB and rewritten stderr preserving raw bytes: PASS.", flush=True)
    request(core_path, "PATCH", core_body(request(core_path), judgeTemplate=driver + "// revised\n"))
    cal_chk = check_code(core_path, "CALIBRATION")
    assert cal_chk["passed"] and "驱动代码" in cal_chk["message"] and "建议重新检查" in cal_chk["message"]
    submit_verdict(cid, reference, "AC")
    assert canary not in dc("logs", "--no-color", "server", "judge", capture=True)
    print("CORE: driver + prefixed solution file, editor line numbers in CE and runtime stderr, driver never exposed, limit review hint: PASS.", flush=True)

    # 同题多语言（C / Java × ACM / CORE）：推导 → 覆盖标定 → 基础标定 → 关闭语言入口 → 历史冻结不变
    def verify_language_lifecycle(spec: dict[str, Any]) -> None:
        nonlocal current_calibration
        p_id, p_path, lang, src = spec["pid"], spec["path"], spec["lang"], spec["source"]
        all_langs = [*spec["base_langs"], spec["new_lang"]]
        set_languages(p_path, all_langs)
        limits = request(f"{p_path}/limits")["languages"]
        assert limits[-1]["limitSource"] == "DERIVED"
        if slug := spec.get("public_slug"):
            ids = [x["id"] for x in all_langs]
            assert [x["languageId"] for x in limits] == ids and [x["id"] for x in request(f"/api/problems/{slug}/languages")["items"]] == ids
        if dlim := spec.get("derived_limits"):
            assert (limits[-1]["cpuNs"], limits[-1]["memoryBytes"]) == dlim
        d_sub = submit_verdict(p_id, src, "AC", lang)
        d_hex, d_pay = frozen_input(d_sub["id"])
        assert d_pay["limitSource"] == "DERIVED"
        if (overhead := spec.get("cpu_overhead_ns")) is not None:
            assert d_pay["limitDerivation"]["languageLimitModel"]["cpuOverheadNs"] == overhead
            d_trial = custom_run(p_id, lang, src, "17 -9\n")
            assert d_trial["status"] == "COMPLETED" and d_trial["stdout"]["text"].strip() == "8"
            assert (d_trial["effectiveLimits"]["cpuNs"], d_trial["effectiveLimits"]["memoryBytes"]) == dlim
        ov_cpu, ov_mem = spec["override"]
        ov = calibrate(p_path, lang, src, ov_cpu, ov_mem, kind="OVERRIDE")
        assert ov["status"] == "VALID" and ov["kind"] == "OVERRIDE" and request(f"{p_path}/limits")["languages"][-1]["limitSource"] == "OVERRIDE"
        trial = custom_run(p_id, lang, src, "17 -9\n")
        assert trial["status"] == "COMPLETED" and trial["stdout"]["text"].strip() == "8"
        if lang == "c":
            assert trial["effectiveLimits"]["cpuNs"] == ov_cpu
        o_sub = submit_verdict(p_id, src, "AC", lang)
        o_hex, o_pay = frozen_input(o_sub["id"])
        assert o_pay["limitSource"] == "OVERRIDE" and d_hex == frozen_input(d_sub["id"])[0]
        if ce_src := spec.get("ce_source"):
            ce = submit_verdict(p_id, ce_src, "CE", lang)
            if marker := spec.get("ce_marker"):
                assert marker in ce["message"]
        if rt_src := spec.get("rt_source"):
            rt_err = custom_run(p_id, lang, rt_src, "1 2\n")
            assert rt_err["status"] == "RUNTIME_ERROR" and spec["rt_marker"] in rt_err["stderr"]["text"]
        base_cal = calibrate(p_path, lang, src, *spec["base"], kind="BASE")
        assert base_cal["status"] == "VALID" and base_cal["kind"] == "BASE"
        if inv_exp := spec.get("inverse_cpp"):
            inv = request(f"{p_path}/limits")["languages"][0]
            assert (inv["limitSource"], inv["cpuNs"], inv["memoryBytes"], inv["calibrationId"]) == (*inv_exp, base_cal["id"])
        else:
            assert [x["limitSource"] for x in request(f"{p_path}/limits")["languages"]] == ["DERIVED", "BASE"]
        if spec.get("update_cal"):
            current_calibration = base_cal
        if spec.get("remove_after_base"):
            set_languages(p_path, spec["base_langs"])
            assert request(f"{p_path}/limits")["languages"][0]["calibrationId"] == base_cal["id"]
            submit_verdict(p_id, spec["cpp_recheck"], "AC")
            assert request(f"/api/submissions/{o_sub['id']}")["verdict"] == "AC" and o_hex == frozen_input(o_sub["id"])[0]
        assert d_hex == frozen_input(d_sub["id"])[0]

    cpp_acm = request(problem_path)["allowedLanguages"][0]
    c_source = '#include <stdio.h>\nint main(void){long long a,b;scanf("%lld%lld",&a,&b);printf("%lld\\n",a+b);}'
    verify_language_lifecycle(dict(
        pid=pid, path=problem_path, lang="c", base_langs=[{"id": "cpp", "starterCode": cpp_acm["starterCode"], "judgeTemplate": None}],
        new_lang=c_acm, source=c_source, override=(2000000000, 134217728), base=(2000000000, 134217728),
        public_slug="e2e-plus", update_cal=True,
    ))
    language_inputs = [{"id": "cpp", "starterCode": cpp_acm["starterCode"], "judgeTemplate": None}, c_acm]

    c_driver = '#include "solution.c"\nint main(void){long long a,b;scanf("%lld%lld",&a,&b);printf("%lld\\n",add(a,b));}\n'
    c_ref = "long long add(long long a,long long b){ return a + b; }\n"
    cpp_core = request(core_path)["allowedLanguages"][0]
    core_languages = [{"id": "cpp", "starterCode": cpp_core["starterCode"], "judgeTemplate": cpp_core["judgeTemplate"]},
                      {"id": "c", "starterCode": "long long add(long long a,long long b);", "judgeTemplate": c_driver}]
    set_languages(core_path, core_languages)
    submit_verdict(cid, c_ref, "AC", "c")
    assert "solution.c:1:" in submit_verdict(cid, c_ref.replace("a + b", "missingCName"), "CE", "c")["message"]
    set_languages(core_path, [core_languages[1]])
    assert request(f"{core_path}/limits")["languages"][0]["limitSource"] == "DERIVED"
    assert [x["id"] for x in request("/api/problems/e2e-core/languages")["items"]] == ["c"]
    submit_verdict(cid, c_ref, "AC", "c")
    set_languages(core_path, core_languages)
    print("C/C++ same-problem ACM + CORE, derived limits, override, closed base-language entry and frozen history: PASS.", flush=True)

    j_in = "var in=new java.util.StringTokenizer(new String(System.in.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));"
    j_driver = f"public class Main {{ public static void main(String[] args) throws Exception {{ {j_in}System.out.println(new Solution().add(Long.parseLong(in.nextToken()),Long.parseLong(in.nextToken()))); }} }}\n"
    j_prog = f"public class Main {{ public static void main(String[] args) throws Exception {{ {j_in}System.out.println(Long.parseLong(in.nextToken())+Long.parseLong(in.nextToken())); }} }}\n"
    j_sol = "class Solution {\n public long add(long a,long b){ return a+b; }\n}\n"
    for spec in (
        dict(pid=pid, path=problem_path, lang="java", base_langs=language_inputs, new_lang={"id": "java", "starterCode": "", "judgeTemplate": None},
             source=j_prog, override=(1000000000, 268435456), base=(3480000000, 360 << 20), derived_limits=(6680000000, 200 << 20),
             cpu_overhead_ns=280000000, ce_source=j_prog.replace("Long.parseLong(in.nextToken())+Long.parseLong(in.nextToken())", "missingJavaName"),
             inverse_cpp=("DERIVED", 1000000000, 256 << 20), remove_after_base=True, cpp_recheck=source, update_cal=True),
        dict(pid=cid, path=core_path, lang="java", base_langs=core_languages, new_lang={"id": "java", "starterCode": "", "judgeTemplate": j_driver},
             source=j_sol, override=(1000000000, 268435456), base=(3480000000, 360 << 20), derived_limits=(3480000000, 360 << 20),
             cpu_overhead_ns=280000000, ce_source=j_sol.replace("a+b", "missingJavaName"), ce_marker="Solution.java:2:",
             rt_source=j_sol.replace("return a+b;", 'throw new IllegalStateException("fixture");'), rt_marker="Solution.java:2",
             inverse_cpp=("DERIVED", 1000000000, 256 << 20), remove_after_base=True, cpp_recheck=reference),
    ):
        verify_language_lifecycle(spec)
    print("Java ACM + CORE, derived/override/base limits, custom run, formal submissions, editor diagnostics and frozen history: PASS.", flush=True)

    # 暂停新提交开关 + 第二账号独立会话隔离 + Outbox 安全校验
    restart(accepting=False)
    assert request(f"/api/submissions/{first['id']}")["verdict"] == "AC"
    assert submit(pid, source, key=first_key, expect=200)[1]["id"] == first["id"]
    assert submit(pid, source, expect=503)[1]["code"] == "SUBMISSIONS_PAUSED"
    restart(accepting=True)
    assert submit(pid, source, key=first_key, expect=200)[1]["id"] == first["id"]
    print("Rollback switch preserves reads, replay and stored facts: PASS.", flush=True)

    admin_opener, admin_csrf, admin_owner = opener, csrf, owner
    opener = Admin(origin).opener
    csrf = None
    owner = login_with_new_password("e2euser", other["temporaryPassword"], "E2e-User-Password")
    assert request(f"/api/submissions/{first['id']}", expect=404)["code"] == "SUBMISSION_NOT_FOUND"
    assert request(f"/api/submission-requests/{first_key}", expect=404)["code"] == "SUBMISSION_NOT_FOUND"
    assert submit(pid, source, expected_owner=admin_owner, expect=409)[1]["code"] == "SESSION_CHANGED"
    user_val = submit_verdict(pid, source, "AC")
    opener, csrf, owner = admin_opener, admin_csrf, admin_owner
    assert request(f"/api/submissions/{user_val['id']}", expect=404)["code"] == "SUBMISSION_NOT_FOUND"
    print("USER/ADMIN ownership and account-switch precondition: PASS.", flush=True)

    columns = sql("SELECT column_name FROM information_schema.columns "
                  "WHERE table_schema='cherry_server' AND table_name='task_outbox'")
    assert set(columns.splitlines()) == {"event_id", "kind", "task_id", "attempt_no",
                                         "available_at", "published_at", "settled_at"}
    with admin_session(origin, password) as admin:
        authoring(admin)


def check_judge_node_ui(stack: Development) -> None:
    """只在临时栈运行，Playwright 按容器所属目录再次核对节点。"""
    stack.start()
    archive = stack.home / "interval-sum.zip"
    write_cases(archive)
    subprocess.run(
        ["npm", "run", "test:e2e", "--", "--config", "e2e/live.config.ts", "judge-node.spec.ts"],
        cwd=ROOT / "apps/web", check=True, timeout=240,
        env={**os.environ, "CHERRY_LIVE_ORIGIN": stack.config["DEV_ORIGIN"], "CHERRY_LIVE_ZIP": str(archive)},
    )
    stack.wait_ready()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preflight", action="store_true")
    parser.add_argument("--judge-node-ui", action="store_true", help="只运行真实判题节点离线与恢复的浏览器回归")
    parser.add_argument("--judge-image", default="cherry-oj-judge:local")
    args = parser.parse_args()
    if not __debug__:
        parser.error("端到端测试依赖断言，请关闭 -O 和 PYTHONOPTIMIZE")
    for item in ("apps/server/cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar", "apps/web/dist/index.html"):
        require((ROOT / item).is_file(), f"请先构建 {item}")
    subprocess.run(["docker", "image", "inspect", "--", args.judge_image],
                   check=True, timeout=20, stdout=subprocess.DEVNULL)
    if args.preflight:
        print("预检通过，未启动服务。")
        return 0
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="cherry-recovery-") as temp:
        with isolated(Path(temp) / "trial", args.judge_image) as stack:
            stack.bootstrap()
            if args.judge_node_ui:
                check_judge_node_ui(stack)
            else:
                stack.compose("up", "-d", "--wait", "server")
                stack.compose("up", "-d", "--wait", "web")
                stack.wait_subscriptions()
                exercise(stack)
    print("E2E PASS，隔离服务已清理。", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
