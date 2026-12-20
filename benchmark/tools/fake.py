"""测试替身（假执行器、假 judge）与测试公共辅助函数。"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
from pathlib import Path
from typing import Any, Callable

from corpus import Corpus, JUDGE_SOURCE_LANGUAGES, Problem

REAL_CORPUS = Path(__file__).resolve().parents[1] / "corpus"
Respond = Callable[[dict[str, Any]], tuple[int, Any]]

class TempCase(unittest.TestCase):
    def setUp(self) -> None:
        self._temp = tempfile.TemporaryDirectory()
        self.addCleanup(self._temp.cleanup)
        self.dir = Path(self._temp.name).resolve()

def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

def edit_json(path: Path, change: Callable[[Any], Any]) -> None:
    val = json.loads(path.read_text(encoding="utf-8"))
    change(val)
    write_json(path, val)

def copy_corpus(dst_parent: Path) -> Path:
    shutil.copytree(REAL_CORPUS, root := dst_parent / "corpus")
    return root

def quiet(fn: Callable[..., Any], *args: Any) -> Any:
    with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
        return fn(*args)

_FAKE_EXECUTOR_SCRIPT = r'''#!{python}
import json, os, stat, sys, time
from pathlib import Path
S = json.loads((Path(__file__).resolve().parent / "fake-executor.json").read_text())
def refuse(m, c=1):
    sys.stderr.write("sandbox: " + m + "\n")
    sys.exit(c)
if len(sys.argv) != 3 or sys.argv[1] != "--box":
    refuse("usage")
idx, box = int(sys.argv[2]), Path(S["boxes"]) / sys.argv[2]
if not stat.S_ISFIFO(os.fstat(0).st_mode) or (set(os.environ) - {"__CF_USER_TEXT_ENCODING", "LC_CTYPE", "PYTHONUTF8"}):
    refuse("stdin or env")
if any((st := p.lstat()).st_uid != os.getuid() or st.st_mode & 0o022 for p in (box, box / "in", box / "out", box / "spec", box / "stdin")) or any((box / "out").iterdir()) or not (data := (box / "spec").read_bytes()).endswith(b"\0"):
    refuse("box or spec")
spec = {}
for rec in data[:-1].split(b"\0"):
    k, sep, v = rec.decode().partition("=")
    if not sep:
        refuse("spec kv")
    spec.setdefault(k, []).append(v)
if len(spec.get("toolchain", [])) != 1 or any(len(spec.get(k, [])) != 1 or int(spec[k][0]) <= 0 for k in ("cpu_ns", "clock_ns", "memory_bytes", "max_processes", "stdout_max_bytes", "stderr_max_bytes")):
    refuse("spec")
with open(S["calls"], "a") as f:
    f.write(json.dumps({"box": idx, "toolchain": spec["toolchain"][0], "arg": spec["arg"], "input": spec.get("input", []), "limits": {k: int(v[0]) for k, v in spec.items() if k.endswith(("_ns", "_bytes", "_processes"))}, "stdin": (box / "stdin").read_text(errors="replace")}) + "\n")
facts = {"version": 1, "exitCode": 0, "signal": 0, "cpuNs": 1000000, "memoryBytes": 1048576, "clockNs": 2000000, "reason": "", "oom": 0, "oomKill": 0, "memoryMaxEvents": 0, "pidsMaxEvents": 0, "cancelled": False, "outputExceeded": False, "stdoutBytes": 0, "stderrBytes": 0, "outputs": [], "error": ""}
stdout, stderr, code, src = "", "", 0, (box / "in/0").read_text()
if spec["arg"][0] in ("g++", "gcc"):
    if "COMPILE_ERROR" in src:
        facts["exitCode"], stderr = 1, "Main.cpp: error: COMPILE_ERROR"
    else:
        (art := box / "out/artifact-0").write_bytes((box / "in/0").read_bytes())
        art.chmod(0o600)
        facts["outputs"] = [{"index": 0, "path": "Main", "sizeBytes": len(src)}]
else:
    beh = json.loads(first.split("FAKE", 1)[1]) if (first := (src.splitlines() or [""])[0]).startswith("// FAKE") else {}
    time.sleep(beh.get("sleep", 0))
    facts.update(beh.get("facts", {}))
    stdout, stderr, code = beh.get("stdout", ""), beh.get("stderr", ""), beh.get("exit", 0)
    if beh.get("leftover"):
        (box / "out/unexpected").write_text("x")
facts["stdoutBytes"], facts["stderrBytes"] = len(stdout), len(stderr)
for n, txt in (("stdout", stdout), ("stderr", stderr)):
    (p := box / "out" / n).write_text(txt)
    p.chmod(0o600)
if code:
    refuse("reclaim" if code == 1 else "unreclaimed", code)
print(json.dumps(facts))
'''

def install_executor(directory: Path, boxes: Path, box_count: int = 2) -> tuple[Path, Path]:
    directory.mkdir(parents=True, exist_ok=True)
    (binary := directory / "sandbox").write_text(_FAKE_EXECUTOR_SCRIPT.replace("{python}", sys.executable))
    binary.chmod(0o755)
    write_json(directory / "fake-executor.json", {"boxes": str(boxes), "calls": str(directory / "calls.jsonl")})
    for i in range(box_count):
        (boxes / str(i)).mkdir(parents=True, exist_ok=True, mode=0o700)
    (config := directory / "executor.conf").write_text(
        f"toolchains={directory / 'toolchains'}\nboxes={boxes}\ncgroup={directory / 'jobs'}\nbox_count={box_count}\n"
        f"service_uid={os.getuid()}\nservice_gid={os.getgid()}\npayload_uid=61100\npayload_gid=61100\ninit_uid=61400\ninit_gid=61400\n")
    (directory / "jobs").mkdir(exist_ok=True)
    return binary, config

def program(**behaviour: object) -> str:
    return f"// FAKE {json.dumps(behaviour)}\nint main() {{}}\n"

def executor_calls(directory: Path) -> list[dict[str, Any]]:
    return [json.loads(ln) for ln in p.read_text().splitlines()] if (p := directory / "calls.jsonl").exists() else []

def _se(message: str) -> tuple[int, dict[str, Any]]:
    return 200, {"verdict": "SE", "message": message}

def _row(idx: int, name: str, verdict: str) -> dict[str, Any]:
    return {"idx": idx, "name": name, "verdict": verdict, "cpuNs": 1_000_000, "memoryBytes": 1 << 20, **({"diff": {"line": 1, "got": "x"}} if verdict == "WA" else {})}

def judge_result(problem: Problem, verdict: str, testcases: tuple[str, ...], message: str | None = None) -> dict[str, Any]:
    return {"verdict": verdict, "score": 100 if verdict == "AC" else 0, **({"message": message} if message is not None else {}),
            **({"testDataDigest": problem.digest, "testcaseResults": [_row(i, n, v) for i, (n, v) in enumerate(zip(problem.testcase_names, testcases), 1)]} if testcases else {})}

def ideal_problem(problem: Problem, location: Path, strict_whitespace: bool = False) -> Respond:
    wrong = f"strictWhitespace:{'false' if strict_whitespace else 'true'}"
    by_src = {(s.language, s.source): s for s in problem.submissions.values() if wrong not in s.requires}
    trials = {((problem.submissions[c.source].language, problem.submissions[c.source].source) if c.source else ("cpp", c.source_text), tuple((t.input, t.expected) for t in c.testcases)): c for c in problem.trials.values()}
    def respond(req: dict[str, Any]) -> tuple[int, Any]:
        lang, key = req["languageId"], (req["languageId"], req.get("solutionSource", req["source"]))
        if (supported := lang in JUDGE_SOURCE_LANGUAGES.values()) is False:
            if "solutionSource" in req:
                return _se(f'language "{lang}" does not accept a solution file')
            return _se("sandbox executor refused the request: sandbox: toolchain python is not installed as a root-owned directory" if lang == "python" else f'unknown language: "{lang}"')
        if req["mode"] == "trial":
            case = trials[(key, tuple((t["input"], t.get("expected")) for t in req["testcases"]))]
            rows = [{**_row(i, t.name, t.verdict), "stderr": {"excerpt": "", "bytes": 0}, **({"output": {"excerpt": "3\n", "bytes": 2}} if t.verdict in ("RAN", "AC", "WA") else {}),
                     **{lbl: {"excerpt": chk.value, "bytes": len(chk.value.encode("utf-8"))} for lbl, chk in (("output", t.output), ("stderr", t.stderr)) if chk is not None}}
                    for i, t in enumerate(case.testcases, 1)]
            return 200, {"verdict": case.verdict, "score": 100 if case.verdict == "AC" else 0, "testcaseResults": rows}
        if req["testDataLocation"] != str(location):
            return _se("load testcases: unsupported test data location")
        if any((location / f"{n}{s}").read_bytes() != (problem.testdata / f"{n}{s}").read_bytes() for n in problem.testcase_names for s in (".in", ".out")):
            return _se("testdata changed")
        sub = by_src[key]
        return 200, judge_result(problem, sub.verdict, sub.testcases, (sub.message.value if sub.message else "main.cpp: error: compile failed") if sub.verdict == "CE" else None)
    return respond

def ideal_corpus(corpus: Corpus, root: Path, strict_whitespace: bool = False) -> Respond:
    responders, samples = {n: ideal_problem(p, root / n, strict_whitespace) for n, p in corpus.problems.items()}, {f"attack-{s.name}": s for s in corpus.attack_samples}
    def respond(req: dict[str, Any]) -> tuple[int, Any]:
        pid = req["problemId"]
        if not (pid.startswith("attack-") and corpus.attack_common):
            return responders[pid](req)
        if req["testDataLocation"] != str(root / "attack-common"):
            return _se("unsupported test data location")
        digest = corpus.attack_common.digest
        if pid == "attack-probe":
            return 200, {"verdict": "AC", "score": 100, "memoryBytes": 1 << 20, "testDataDigest": digest, "testcaseResults": [_row(1, "1", "AC")]}
        kind, value = samples[pid].judge  # type: ignore[misc]
        verdict = value if kind == "verdict" else "WA"
        return 200, {"verdict": verdict, "score": 100 if verdict == "AC" else 0, "testDataDigest": digest, "testcaseResults": [_row(1, "1", verdict)]}
    return respond

class FakeJudge:
    def __init__(self, respond: Respond, version: str = "0.0.0-fake") -> None:
        self.respond, self.version, self.requests = respond, version, []
        outer = self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args: Any) -> None:
                pass
            def _send(self, status: int, payload: Any) -> None:
                data = payload.encode() if isinstance(payload, str) else json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            def do_GET(self) -> None:
                self._send(200, {"name": "cherry-oj-judge", "version": outer.version}) if self.path == "/version" else self._send(404, {"error": "not found"})
            def do_POST(self) -> None:
                outer.requests.append(body := json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self._send(*outer.respond(body))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}"
    def __enter__(self) -> FakeJudge:
        self.thread.start()
        return self
    def __exit__(self, *exc: object) -> None:
        self.server.shutdown()
        self.server.server_close()
