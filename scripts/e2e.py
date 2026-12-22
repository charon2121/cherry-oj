#!/usr/bin/env python3
"""端到端验证：隔离 MySQL/Redis/Kafka + 五个真实 Java 服务 + Compose Judge 节点。

测试数据遵循 docs/protocols/testdata.md：problem-service 写到 <output>/problem-testdata，
judge 容器按同一绝对路径只读挂载（macOS 通过独立 Linux 卷镜像），跨服务只传地址。
需在 Maven 打包与本地 Judge 镜像构建后执行；--keep 会保留现场直至出现 <output>/stop。
"""

from __future__ import annotations

import argparse
import hashlib
import http.cookiejar
import io
import json
import os
import secrets
import shutil
import socket
import subprocess
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from contextlib import ExitStack
from pathlib import Path
from typing import Any, Callable, Sequence

ROOT = Path(__file__).resolve().parents[1]
CUSTOM_RUN_TIMEOUT_NS = 210_000_000_000
SERVICES = ("user", "judging", "problem", "submission", "gateway")
HOST_ENV_KEYS = ("PATH", "HOME", "TMPDIR", "JAVA_HOME", "LANG", "LC_ALL",
                 "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH")


def free_ports() -> dict[str, int]:
    # 同时占住端口，避免系统把前一个服务刚释放的端口分给下一个服务。
    ports = {}
    with ExitStack() as stack:
        for key in (*SERVICES, "mysql", "redis", "kafka", "judge", "web"):
            sock = stack.enter_context(socket.socket())
            sock.bind(("127.0.0.1", 0))
            ports[key] = sock.getsockname()[1]
    return ports


def sha256_file(path: Path) -> bytes:
    digest = hashlib.sha256()
    with path.open("rb") as incoming:
        for chunk in iter(lambda: incoming.read(1048576), b""):
            digest.update(chunk)
    return digest.digest()


def zip_of(cases: Sequence[tuple[str, bytes, bytes]]) -> bytes:
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
        items = [("测试数据/", b""), *((f"测试数据/{n}.{e}", c) for n, i, o in cases for e, c in (("in", i), ("out", o))), ("__MACOSX/._data", b"\xff")]
        for name, content in items:
            archive.writestr(name, content)
    return data.getvalue()


def problem_body(row: dict[str, Any], slug: str, title: str, statement: str, output_desc: str, starter_code: str = "", **changes: Any) -> dict[str, Any]:
    return {
        "slug": slug, "title": title, "statementMarkdown": statement, "inputDescriptionMarkdown": "两个整数。",
        "outputDescriptionMarkdown": output_desc, "constraintsMarkdown": None, "hintMarkdown": None,
        "difficulty": "EASY", "tags": [], "samples": [{"ordinal": 1, "input": "1 2", "output": "3", "explanationMarkdown": None}],
        "starterCode": starter_code, "rowVersion": row["rowVersion"], **changes,
    }


def serve_browser_proxy(dist: Path, base: str, port: int, name: str, out_dir: Path) -> None:
    import http.server
    import threading
    import urllib.parse

    assert (dist / "index.html").is_file(), "Build Web before --keep"

    class BrowserProxy(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a: Any, **kw: Any) -> None:
            super().__init__(*a, directory=str(dist), **kw)

        def log_message(self, *a: Any) -> None:
            pass

        def api(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 2 * 1024 * 1024:
                return self.send_error(413)
            body = self.rfile.read(length) if length else None
            headers = {k: v for k, v in self.headers.items() if k.lower() not in {"host", "connection", "content-length"}}
            req = urllib.request.Request(base + self.path, body, headers, method=self.command)
            try:
                resp: Any = urllib.request.urlopen(req, timeout=CUSTOM_RUN_TIMEOUT_NS / 1e9 if self.path == "/api/custom-runs" else 30)
            except urllib.error.HTTPError as err:
                resp = err
            with resp:
                content = resp.read()
                self.send_response(resp.status)
                for k, v in resp.headers.items():
                    if k.lower() not in {"connection", "transfer-encoding", "content-length"}:
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

        def do_GET(self) -> None:
            if self.path.startswith("/api/"):
                return self.api()
            if not (dist / urllib.parse.urlsplit(self.path).path.lstrip("/")).is_file():
                self.path = "/index.html"
            super().do_GET()

        do_POST = do_PATCH = do_PUT = do_DELETE = api

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), BrowserProxy)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print("Browser URL:", f"http://{name}.localhost:{port}/problems/e2e-plus", flush=True)
    print("Hand test: Gateway", base, "; test user e2euser / E2e-User-Password. Create", out_dir / "stop", "to clean up.", flush=True)
    while not (out_dir / "stop").exists():
        time.sleep(1)


def main() -> int:
    parser = argparse.ArgumentParser(description="在独立的数据库、端口和卷上运行端到端回归。")
    parser.add_argument("--keep", action="store_true", help="验证后保留环境供浏览器联调")
    parser.add_argument("--judge-image", default="cherry-oj-judge:local", help="使用本地已构建的判题镜像")
    parser.add_argument("--preflight", action="store_true", help="只检查工具、应用包和本地镜像，不启动服务")
    args = parser.parse_args()
    if not __debug__:
        parser.error("端到端验证依赖断言，请关闭 -O 和 PYTHONOPTIMIZE。")

    out_dir = Path(tempfile.mkdtemp(prefix="cherry-e2e-")).resolve()
    testdata_root = out_dir / "problem-testdata"
    testdata_root.mkdir(mode=0o755)
    testdata_root.chmod(0o755)
    name, applications = "cherry-e2e-" + uuid.uuid4().hex[:8], out_dir / "applications"
    processes: list[subprocess.Popen[bytes]] = []
    logs: list[Any] = []
    ports = free_ports()
    print("隔离项目", name, "输出目录", out_dir, flush=True)

    env = {k: os.environ[k] for k in HOST_ENV_KEYS if k in os.environ}
    env.update(
        JUDGE_BIND_ADDRESS="127.0.0.1", CHERRY_JUDGE_CONTROL_TOKEN=secrets.token_urlsafe(32), JUDGE_NODE_ID=name,
        E2E_JUDGE_OVERRIDE=str(out_dir / "judge.json"), JUDGE_CPUS="2",
        JUDGE_TESTDATA_VOLUME=f"{name}-testdata", JUDGE_NODE_LANGUAGES="cpp,c,java", CHERRY_TEST_DATA_ROOT=str(testdata_root),
        JUDGE_STRICT_WHITESPACE="false", JUDGE_PORT=str(ports["judge"]), JUDGE_ADVERTISE_URL=f"http://127.0.0.1:{ports['judge']}",
        JUDGE_CONTROL_PLANE_URL=f"http://host.docker.internal:{ports['judging']}", JUDGE_HEARTBEAT_INTERVAL="1s",
        E2E_DB_PASSWORD=secrets.token_urlsafe(24), E2E_MYSQL_PORT=str(ports["mysql"]),
        E2E_REDIS_PORT=str(ports["redis"]), E2E_KAFKA_PORT=str(ports["kafka"]),
    )

    # macOS 测试节点读 Linux 卷里的协议目录，Linux 直接使用只读挂载。
    mac_assets, asset_volume = os.uname().sysname == "Darwin", f"{name}-assets"
    judge: dict[str, Any] = {"image": args.judge_image, "pull_policy": "never"}
    override: dict[str, Any] = {"services": {"judge": judge}}
    if mac_assets:
        judge["volumes"] = [{"type": "volume", "source": "assets", "target": str(testdata_root), "read_only": True}]
        override["volumes"] = {"assets": {"name": asset_volume}}
    Path(env["E2E_JUDGE_OVERRIDE"]).write_text(json.dumps(override))
    compose = ["docker", "compose", "--env-file", os.devnull, "-f", str(ROOT / "compose.e2e-test.yaml"), "-p", name]

    def run(cmd: Sequence[str], **kw: Any) -> subprocess.CompletedProcess[bytes]:
        kw.setdefault("env", env)
        kw.setdefault("stderr", subprocess.PIPE)
        return subprocess.run(cmd, check=True, stdout=subprocess.PIPE, **kw)

    def dc(*cmd: str, **kw: Any) -> subprocess.CompletedProcess[bytes]:
        return run([*compose, *cmd], **kw)

    def sync_assets() -> None:
        if not mac_assets:
            return
        dc("create", "--no-build", "judge")
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode="w", dereference=False) as out:
            out.add(testdata_root, arcname=".")
        run(["docker", "run", "--rm", "--network", "none", "--user", "0", "--entrypoint", "tar", "-i",
             "-v", f"{asset_volume}:/assets", args.judge_image, "--no-same-owner", "-xf", "-", "-C", "/assets"], input=archive.getvalue())

    def sql(statement: str) -> str:
        try:
            return dc("exec", "-T", "mysql", "sh", "-c",
                      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=TCP -h127.0.0.1 -uroot -N -B', input=statement.encode()).stdout.decode().strip()
        except subprocess.CalledProcessError as err:
            with (out_dir / "sql-errors.log").open("ab") as f:
                f.write(err.stderr)
            raise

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

    def freeze_jars() -> None:
        applications.mkdir(mode=0o700)
        digests: dict[str, str] = {}
        for svc in SERVICES:
            src = ROOT / f"apps/server/{svc}-service/target/{svc}-service-0.0.1-SNAPSHOT.jar"
            first = hashlib.sha256()
            with src.open("rb") as inc, (applications / f"{svc}.jar").open("xb") as out:
                for chunk in iter(lambda: inc.read(1048576), b""):
                    first.update(chunk)
                    out.write(chunk)
            if first.digest() != sha256_file(src):
                raise RuntimeError("build artifact changed while freezing: " + svc)
            digests[svc] = first.hexdigest()
        (out_dir / "application-digests.json").write_text(json.dumps(digests, indent=2) + "\n")

    def start(service: str, extra: dict[str, str] | None = None) -> tuple[list[str], dict[str, str], Any]:
        cfg = dict(
            env, SERVER_PORT=str(ports[service]), CHERRY_LOG_PATH=str(out_dir / "logs"),
            CHERRY_USER_SERVICE_URL=f"http://127.0.0.1:{ports['user']}", CHERRY_PROBLEM_SERVICE_URL=f"http://127.0.0.1:{ports['problem']}",
            CHERRY_JUDGING_BASE_URL=f"http://127.0.0.1:{ports['judging']}", CHERRY_JUDGING_SERVICE_URL=f"http://127.0.0.1:{ports['judging']}",
            CHERRY_SUBMISSION_SERVICE_URL=f"http://127.0.0.1:{ports['submission']}", CHERRY_REDIS_PORT=str(ports["redis"]),
            CHERRY_KAFKA_BOOTSTRAP_SERVERS=f"127.0.0.1:{ports['kafka']}", CHERRY_TEST_DATA_ROOT=str(testdata_root),
            CHERRY_JUDGE_NODE_LEASE_DURATION="4s", CHERRY_WEB_ORIGIN=f"http://{name}.localhost:{ports['web']}",
            CHERRY_SUBMISSION_MESSAGING_ENABLED="true", CHERRY_SUBMISSION_ACCEPTING="true",
            CHERRY_FORMAL_JUDGING_ENABLED="true", CHERRY_SERVICE_IDENTITY_DIR=str(out_dir / "service-identity"),
        )
        # 仅判题服务需要接受容器经 host.docker.internal 发起的注册和心跳。
        if service != "judging":
            cfg["SERVER_ADDRESS"] = "127.0.0.1"
        for db in ("user", "problem", "judging", "submission"):
            cfg.update({f"CHERRY_{db.upper()}_DB_URL": f"jdbc:mysql://127.0.0.1:{ports['mysql']}/cherry_{db}?serverTimezone=UTC",
                        f"CHERRY_{db.upper()}_DB_USERNAME": "root", f"CHERRY_{db.upper()}_DB_PASSWORD": env["E2E_DB_PASSWORD"]})
        if extra:
            cfg.update(extra)
        log = (out_dir / f"{service}.log").open("ab")
        logs.append(log)
        return ["java", "-Xmx256m", "-jar", str(applications / f"{service}.jar")], cfg, log

    def launch(service: str, extra: dict[str, str] | None = None, label: str | None = None, timeout: int = 90) -> subprocess.Popen[bytes]:
        cmd, cfg, log = start(service, extra)
        proc = subprocess.Popen(cmd, env=cfg, cwd=out_dir, stdout=log, stderr=log)
        processes.append(proc)
        wait(lambda: json.load(urllib.request.urlopen(f"http://127.0.0.1:{ports[service]}/actuator/health", timeout=3))["status"] == "UP", label or service, timeout)
        return proc

    def wait_nodes(expected: int, description: str) -> None:
        wait(lambda: sql("SELECT COUNT(*) FROM cherry_judging.judge_node WHERE lease_expires_at>UTC_TIMESTAMP(6)") == str(expected), description)

    def stop_proc(proc: subprocess.Popen[bytes], kill: bool = False) -> None:
        (proc.kill if kill else proc.terminate)()
        proc.wait(timeout=15)

    def stop_services() -> None:
        for proc in processes:
            if proc.poll() is None:
                proc.terminate()
        for proc in processes:
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                stop_proc(proc, kill=True)
        for log_handle in logs:
            log_handle.close()

    def stop_compose() -> None:
        try:
            for svc in ("judge", "mysql", "kafka"):
                try:
                    (out_dir / f"{svc}.log").write_bytes(dc("logs", "--no-color", svc).stdout)
                except (OSError, subprocess.CalledProcessError):
                    print(f"无法保存 {svc} 的日志", flush=True)
        finally:
            dc("down", "-v", stderr=None)

    def clear_temporary_files() -> None:
        (out_dir / "compose.env.json").unlink(missing_ok=True)
        for directory in (applications, out_dir / "service-identity"):
            if directory.exists():
                shutil.rmtree(directory)

    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    base, csrf, owner = f"http://127.0.0.1:{ports['gateway']}", None, None
    request_ids: list[str] = []
    submissions: list[dict[str, str]] = []

    def request(path: str, method: str = "GET", body: Any = None, content_type: str = "application/json", expect: int = 200, extra_headers: dict[str, str] | None = None) -> Any:
        nonlocal csrf
        headers = {"Origin": f"http://{name}.localhost:{ports['web']}"}
        if method != "GET":
            csrf = csrf or request("/api/auth/csrf")["token"]
            headers.update({"X-CSRF-Token": csrf, "Content-Type": content_type})
            if path.startswith("/api/admin/"):
                headers["X-Expected-User-Id"] = owner or ""
        if extra_headers:
            headers.update(extra_headers)
        payload = body if isinstance(body, bytes) else None if body is None else json.dumps(body).encode()
        try:
            with opener.open(urllib.request.Request(base + path, payload, headers, method=method),
                             timeout=CUSTOM_RUN_TIMEOUT_NS / 1e9 if path == "/api/custom-runs" else 120) as resp:
                status, content, rid = resp.status, resp.read(), resp.headers.get("X-Request-Id")
        except urllib.error.HTTPError as err:
            status, content, rid = err.code, err.read(), err.headers.get("X-Request-Id")
        result = json.loads(content) if content else None
        if status != expect:
            raise AssertionError(f"{method} {path}: expected {expect}, got {status}: {result}")
        if rid:
            request_ids.append(rid)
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
        if expect == 200:
            sync_assets()
        return res

    def submit(pid: str, code: str, language: str = "cpp", key: str | None = None, expect: int = 201, expected_owner: str | None = None) -> tuple[str, Any]:
        idem = key or str(uuid.uuid4())
        return idem, request("/api/submissions", "POST", {"problemId": pid, "languageId": language, "source": code},
                             expect=expect, extra_headers={"Idempotency-Key": idem, "X-Expected-User-Id": expected_owner or owner or ""})

    def custom_run(pid: str, language: str, code: str, input_text: str) -> dict[str, Any]:
        return request("/api/custom-runs", "POST", {"problemId": pid, "languageId": language, "source": code, "inputText": input_text},
                       extra_headers={"X-Expected-User-Id": owner or ""})

    def frozen_input(sid: str) -> tuple[str, dict[str, Any]]:
        raw_hex = sql(f"SELECT HEX(CAST(payload AS CHAR)) FROM cherry_submission.judge_input WHERE submission_id='{sid}'")
        return raw_hex, json.loads(bytes.fromhex(raw_hex).decode())

    def attempts(sid: str) -> list[str]:
        return sql(f"""
            SELECT CONCAT_WS('/', a.status, a.error_code, a.node_id)
            FROM cherry_judging.judge_attempt a JOIN cherry_judging.judge_task t ON t.id=a.task_id
            WHERE t.submission_id='{uuid.UUID(sid)}' ORDER BY a.attempt_no
        """).splitlines()

    def finished(sid: str, verdict: str, seconds: int = 90) -> dict[str, Any]:
        res = wait(lambda: r if (r := request(f"/api/submissions/{sid}"))["status"] == "DONE" else None, f"submission {sid}", seconds)
        assert res["verdict"] == verdict, (sid, res["verdict"], verdict)
        assert not {"testcaseResults", "output", "diff", "source", "completeSource", "testDataDigest", "testDataLocation"}.intersection(res)
        if verdict not in {"CE", "SE"}:
            assert "message" not in res
        submissions.append({"id": sid, "verdict": verdict})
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

    with ExitStack() as cleanup:
        for svc in SERVICES:
            assert (ROOT / f"apps/server/{svc}-service/target/{svc}-service-0.0.1-SNAPSHOT.jar").is_file(), f"Package {svc} first"
        run(["java", "-version"])
        images = dc("config", "--images", stderr=None).stdout.decode().splitlines()
        if args.judge_image not in images:
            raise RuntimeError(f"Compose 镜像列表 {images} 中缺少指定的判题镜像 {args.judge_image}")
        # 仅节点必须由本次构建提供。正常运行时 Compose 可自动拉取缺少的基础镜像。
        run(["docker", "image", "inspect", *(images if args.preflight else [args.judge_image])], stderr=None)
        if args.preflight:
            print("预检通过，未启动服务。", flush=True)
            return 0

        # 启动到一半也按逆序清理。任一步失败都要继续后面的清理，并使回归失败。
        cleanup.callback(clear_temporary_files)
        freeze_jars()
        cleanup.callback(stop_compose)
        cleanup.callback(stop_services)
        dc("up", "-d", "mysql", "redis", "kafka", stderr=None)
        wait(lambda: sql("SELECT 1") == "1", "MySQL")
        sql("CREATE DATABASE cherry_user; CREATE DATABASE cherry_problem; CREATE DATABASE cherry_judging; CREATE DATABASE cherry_submission;")
        run([str(ROOT / "scripts/service-identity-keys.sh"), str(out_dir / "service-identity")])
        cmd, cfg, log = start("user")
        subprocess.run([*cmd, "--cherry.auth.mode=bootstrap", "--cherry.auth.bootstrap-username=e2eadmin",
                        "--management.endpoint.health.validate-group-membership=false"],
                       env=cfg, cwd=out_dir, input=b"E2e-Initial-Password\n", stdout=log, stderr=log, check=True, timeout=60)
        initial = {svc: launch(svc) for svc in SERVICES}
        print("Five services healthy; empty judging database, no provision.", flush=True)

        for auth in ("", "Bearer wrong-control"):
            try:
                urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{ports['judging']}/internal/judge-nodes/v1/register", b"{}",
                                                              {"Content-Type": "application/json", "Authorization": auth}), timeout=3)
                raise AssertionError("node control accepted unauthenticated request")
            except urllib.error.HTTPError as err:
                assert err.code == 401 and json.load(err)["code"] == "NODE_UNAUTHORIZED"

        owner = login_with_new_password("e2eadmin", "E2e-Initial-Password", "E2e-Changed-Password")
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
        directory = Path(sql(f"SELECT test_data_location FROM cherry_problem.problem WHERE id=UUID_TO_BIN('{uuid.UUID(pid)}')"))
        assert directory.is_relative_to(testdata_root) and (directory / "testdata.json").is_file() and (directory / "1.in").is_file()
        assert not check_code(problem_path, "ONLINE_JUDGE_NODE")["passed"]
        assert calibrate(problem_path, "cpp", source, 1000000000, 268435456, expect=503)["code"] == "NO_ONLINE_JUDGE_NODE"
        dc("up", "-d", "--no-build", "--wait", "judge", stderr=None)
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

        # Kafka 断连恢复、节点失联 → 有界重试 SE → 恢复、Worker 崩溃接管
        dc("stop", "kafka")
        _, kafka_val = submit(pid, source)
        kafka_id = kafka_val["id"]
        outbox = (f"SELECT event_id FROM cherry_submission.outbox_event WHERE message_key='{uuid.UUID(kafka_id)}' "
                  "AND attempts>0 AND NOT dead_lettered")
        # 刚受理的正常请求也是 PENDING。必须观察到真实投递失败，才能恢复 broker。
        event_id = str(uuid.UUID(wait(lambda: sql(outbox + " AND NOT published"), "等待提交事件首次投递失败")))
        assert request(f"/api/submissions/{kafka_id}")["status"] == "PENDING"
        dc("start", "kafka")
        finished(kafka_id, "AC")
        # Kafka 确认超时后原发送仍可能送达，判题结果可能先于下次投递确认到达。
        wait(lambda: sql(outbox + " AND published") == event_id, f"等待原事件 {event_id} 重投确认")
        assert attempts(kafka_id) == [f"COMPLETED/{name}"]
        print("✓ Kafka 投递失败后重投成功，同一提交仅判一次。", flush=True)

        dc("stop", "kafka")
        _, node_val = submit(pid, source)
        dc("stop", "judge")
        wait_nodes(0, "node lease expired")
        dc("start", "kafka")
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
        stop_proc(initial["judging"], kill=True)
        launch("judging", label="worker successor")
        finished(crash_id, "TLE", 120)
        recovered = attempts(crash_id)
        assert recovered == [f"ABANDONED/LEASE_EXPIRED/{name}", f"COMPLETED/{name}"], recovered
        print("✓ 判题进程中断后旧租约过期，后继进程接管并返回 TLE。", flush=True)

        # 发布期间冻结旧提交。两次切换后再让队列消费，逐次核对实际判题指纹。
        digest_of = lambda sid: sql(f"SELECT a.test_data_digest FROM cherry_judging.judge_attempt a JOIN cherry_judging.judge_task t ON t.id=a.task_id WHERE t.submission_id='{sid}' AND a.status='COMPLETED' ORDER BY a.attempt_no DESC LIMIT 1")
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
        dc("stop", "kafka")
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
        sync_assets()
        assert second["digest"] != uploaded["digest"] and request(f"{problem_path}/publish-check")["ready"]
        assert put_test_data(pid, files, confirmation=confirmation, expect=409)["code"] == "TEST_DATA_CHANGED"
        new_base, new_override = request(f"{problem_path}/limits")["languages"]
        assert new_base["calibrationId"] != copied["calibrationId"] and new_override["calibrationId"] != override["calibrationId"]
        assert new_override["limitSource"] == "OVERRIDE" and new_override["cpuNs"] == 2000000000
        request(f"{problem_path}/calibration/overrides/c?calibrationId={new_override['calibrationId']}&testDataDigest={second['digest']}",
                "DELETE", expect=204)
        assert request(f"{problem_path}/limits")["languages"][1]["limitSource"] == "DERIVED"
        set_languages(problem_path, cpp_only)
        dc("start", "kafka")
        for pending, pinned in ((old_pending, asset), (zip_pending, uploaded)):
            assert frozen_input(pending["id"])[1]["testDataDigest"] == pinned["digest"]
            assert finished(pending["id"], "AC")["testcaseCount"] == pinned["testcaseCount"]
            assert digest_of(pending["id"]) == pinned["digest"]
        assert second["testcaseCount"] == 2 and second["digest"] != asset["digest"]
        assert sql(f"SELECT test_data_location FROM cherry_problem.problem WHERE id=UUID_TO_BIN('{uuid.UUID(pid)}')") != str(directory)
        retained_req = {"submissionId": str(uuid.uuid4()), "problemId": pid, "mode": "submit", "languageId": "cpp",
                        "source": source, "testDataLocation": str(directory), "limits": {"cpuNs": 1000000000, "memoryBytes": 268435456}}
        with urllib.request.urlopen(urllib.request.Request(f"{env['JUDGE_ADVERTISE_URL']}/judge", json.dumps(retained_req).encode(), {"Content-Type": "application/json"}), timeout=30) as resp:
            retained = json.load(resp)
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
        for db in ("submission", "judging"):
            assert canary not in sql(f"SELECT payload FROM cherry_{db}.outbox_event"), db
        for lf in out_dir.glob("*.log"):
            assert canary not in lf.read_text(errors="replace"), lf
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
        stop_proc(initial["submission"])
        paused = launch("submission", {"CHERRY_SUBMISSION_ACCEPTING": "false"}, label="paused submission")
        assert request(f"/api/submissions/{first['id']}")["verdict"] == "AC"
        assert submit(pid, source, key=first_key, expect=200)[1]["id"] == first["id"]
        assert submit(pid, source, expect=503)[1]["code"] == "SUBMISSIONS_PAUSED"
        stop_proc(paused)
        launch("submission", label="resumed submission")
        assert submit(pid, source, key=first_key, expect=200)[1]["id"] == first["id"]
        print("Rollback switch preserves reads, replay and stored facts: PASS.", flush=True)

        admin_opener, admin_csrf, admin_owner = opener, csrf, owner
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        csrf = None
        owner = login_with_new_password("e2euser", other["temporaryPassword"], "E2e-User-Password")
        assert request(f"/api/submissions/{first['id']}", expect=404)["code"] == "SUBMISSION_NOT_FOUND"
        assert request(f"/api/submission-requests/{first_key}", expect=404)["code"] == "SUBMISSION_NOT_FOUND"
        assert submit(pid, source, expected_owner=admin_owner, expect=409)[1]["code"] == "SESSION_CHANGED"
        user_val = submit_verdict(pid, source, "AC")
        opener, csrf, owner = admin_opener, admin_csrf, admin_owner
        assert request(f"/api/submissions/{user_val['id']}", expect=404)["code"] == "SUBMISSION_NOT_FOUND"
        print("USER/ADMIN ownership and account-switch precondition: PASS.", flush=True)

        for db in ("submission", "judging"):
            payloads = sql(f"SELECT payload FROM cherry_{db}.outbox_event")
            for marker in ("completeSource", "testcaseResults", "testDataLocation", "iostream"):
                assert marker not in payloads, (db, marker)

        evidence = {
            "project": name, "ports": ports, "problemId": pid, "slug": "e2e-plus",
            "testDataDigest": second["digest"], "baselineTestDataDigest": asset["digest"],
            "nodeId": sql("SELECT node_id FROM cherry_judging.judge_node LIMIT 1"),
            "calibrationId": current_calibration["id"], "baselineCalibrationId": calibrated["id"],
            "requestIds": request_ids, "submissions": submissions, "workerCrash": "pass", "frozenInput": "pass",
            "result": "pass", "rollback": "pass", "kafkaRecovery": "pass", "nodeRecovery": "pass",
            "core": {"problemId": cid, "slug": "e2e-core", "calibrationId": core_calibrated["id"], "acSubmissionId": core_ac["id"],
                     "userLineCompileError": "solution.cpp:4", "driverCompileError": "Main.cpp:6", "runtimeStderr": "solution.cpp:4", "result": "pass"},
            "webOrigin": f"http://{name}.localhost:{ports['web']}",
        }
        (out_dir / "evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2))
        if args.keep:
            compose_env = {k: v for k, v in env.items() if k.startswith("JUDGE_") or k in {"CHERRY_JUDGE_CONTROL_TOKEN", "CHERRY_TEST_DATA_ROOT"}}
            (out_dir / "compose.env.json").write_text(json.dumps(compose_env))
            os.chmod(out_dir / "compose.env.json", 0o600)
            serve_browser_proxy(ROOT / "apps/web/dist", base, ports["web"], name, out_dir)
    print("E2E PASS，隔离服务已清理，验证结果见", out_dir / "evidence.json", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
