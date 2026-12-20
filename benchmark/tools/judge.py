"""judge 入口：HTTP 客户端、测试数据发布与判题运行器（协议 §7.1）。"""

from __future__ import annotations

import http.client
import json
import os
import shutil
import stat
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterator
from urllib.parse import urlsplit

from corpus import (
    TRIAL_VERDICTS, VERDICTS, AttackCommon, AttackSample, Check, Problem, RequestCase, Submission, TrialCase, worst,
)
from report import AttackResult, DEFAULT_REPEATS, Declared, Item, ProblemResult, brief
from sandbox import CLEAN_MEMORY_LIMIT, NodeInspector, apply_residue

REPEATED_VERDICTS = frozenset({"TLE", "MLE", "OLE"})


class ClientError(Exception):
    """连不上 judge，或响应不是 HTTP。"""

class JudgeClient:
    def __init__(self, url: str) -> None:
        parts = urlsplit(url)
        if parts.scheme != "http" or not parts.hostname:
            raise ClientError(f"judge 地址 {url!r} 必须是 http://主机:端口")
        self.url, self.host, self.port = url.rstrip("/"), parts.hostname, parts.port or 80

    def _request(self, method: str, path: str, body: bytes | None, timeout: float) -> tuple[int, Any]:
        conn = http.client.HTTPConnection(self.host, self.port, timeout=timeout)
        try:
            conn.request(method, path, body, {"Content-Type": "application/json"} if body else {})
            resp = conn.getresponse()
            data = resp.read(64 << 20)
        except (OSError, http.client.HTTPException) as error:
            raise ClientError(f"{method} {self.url}{path}：{error}") from error
        finally:
            conn.close()
        try:
            return resp.status, json.loads(data)
        except ValueError:
            return resp.status, data.decode(errors="replace")

    def version(self) -> dict[str, Any]:
        status, payload = self._request("GET", "/version", None, 10)
        if status != 200 or not isinstance(payload, dict):
            raise ClientError(f"GET {self.url}/version 返回 HTTP {status}，不像 judge")
        return payload

    def judge(self, request: dict[str, Any], timeout: float) -> tuple[int, Any]:
        return self._request("POST", "/judge", json.dumps(request).encode(), timeout)


class PublishError(Exception):
    pass

def publish(problem: Problem, root: Path) -> Path:
    return publish_directory(problem.testdata, root, problem.name)

def publish_directory(source: Path, root: Path, name: str) -> Path:
    if not root.is_absolute():
        raise PublishError(f"发布根 {root} 必须是绝对路径")
    root.mkdir(parents=True, exist_ok=True)
    target = root / name
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(mode=0o755)
    target.chmod(0o755)
    for p in sorted(source.iterdir(), key=lambda x: (x.name == "testdata.json", x.name)):
        shutil.copyfile(p, dst := target / p.name)
        dst.chmod(0o644)
    return target

def untraversable(path: Path) -> list[Path]:
    blocked: list[Path] = []
    for d in (path, *path.parents):
        try:
            if not os.stat(d).st_mode & stat.S_IXOTH:
                blocked.append(d)
        except OSError:
            blocked.append(d)
    return blocked

@contextmanager
def tampered(location: Path, file: str, append_text: str) -> Iterator[None]:
    path = location / file
    original, mode = path.read_bytes(), stat.S_IMODE(path.stat().st_mode)
    try:
        path.write_bytes(original + append_text.encode())
        yield
    finally:
        path.write_bytes(original)
        path.chmod(mode)


@dataclass
class Outcome:
    http_status: int | None = None
    payload: Any = None
    error: str | None = None
    trial: bool = False
    @property
    def result(self) -> dict[str, Any]:
        return self.payload if isinstance(self.payload, dict) else {}
    @property
    def verdict(self) -> str:
        return "ERROR" if self.error else (f"HTTP {self.http_status}" if self.http_status != 200 else str(self.result.get("verdict")))
    @property
    def testcase_results(self) -> list[dict[str, Any]]:
        rows = self.result.get("testcaseResults")
        return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    @property
    def signature(self) -> tuple[str, tuple[str, ...]]:
        return self.verdict, tuple(str(r.get("verdict")) for r in self.testcase_results)
    def failure(self) -> str | None:
        if self.error:
            return f"请求失败：{self.error}"
        if self.http_status != 200:
            return f"HTTP {self.http_status}：{brief(self.payload, 300)}"
        allowed = TRIAL_VERDICTS if self.trial else VERDICTS
        verdict = self.result.get("verdict")
        if not isinstance(verdict, str) or verdict not in allowed:
            return f"响应缺少合法的 verdict，实际 {brief(verdict, 80)}"
        score = self.result.get("score", 0)
        if type(score) is not int or score != (100 if verdict == "AC" else 0):
            return f"score 与整体 verdict {verdict} 不符"
        rows = self.result.get("testcaseResults", [])
        if not isinstance(rows, list) or len(rows) > 1000:
            return "testcaseResults 必须为至多 1000 项的数组"
        for i, row in enumerate(rows, 1):
            if not isinstance(row, dict) or type(row.get("idx")) is not int or row["idx"] != i:
                return f"测试点 {i} 的 idx 不合法或错序"
            if not isinstance(row.get("verdict"), str) or row["verdict"] not in allowed:
                return f"测试点 {i} 的 verdict 不合法"
        if rows and (verdict == "CE" or worst([row["verdict"] for row in rows]) != verdict):
            return f"逐点结果与整体 verdict {verdict} 不符"
        return None


class JudgeRunner:
    def __init__(self, client: JudgeClient, published_root: Path, declared: Declared,
                 repeats: int = DEFAULT_REPEATS, run_id: str = "run") -> None:
        self.client, self.root, self.declared = client, published_root, declared
        self.repeats, self.run_id, self.counter = repeats, run_id, 0

    def _sid(self) -> str:
        self.counter += 1
        return f"bench-{self.run_id}-{self.counter}"

    def _call(self, req: dict[str, Any], testcases: int) -> Outcome:
        try:
            timeout = (testcases + 1) * req["limits"].get("clockNs", 3_000_000_000) / 1e9 + 60
            return Outcome(*self.client.judge(req, timeout), trial=req["mode"] == "trial")
        except ClientError as error:
            return Outcome(error=str(error))

    def _leaks(self, o: Outcome) -> list[str]:
        if self.declared.reveal_expected:
            return []
        return [f"测试点 {r.get('idx')} 的 diff 带出了标准答案（want）" for r in o.testcase_results
                if r.get("verdict") == "WA" and isinstance(r.get("diff"), dict) and "want" in r["diff"]]

    def _compare(self, o: Outcome, verdict: str, testcases: tuple[str, ...] | None,
                 message: Check | None, body: Check | None, digest: str | None, *, negate: bool = False) -> list[str]:
        if f := o.failure():
            return [f]
        diffs: list[str] = []
        if negate and o.verdict == verdict:
            diffs.append(f"整体 verdict 不应是 {verdict}，实际就是 {verdict}")
        if not negate and o.verdict != verdict:
            diffs.append(f"整体 verdict：预期 {verdict}，实际 {o.verdict}")
        if testcases is not None:
            act = [str(r.get("verdict")) for r in o.testcase_results]
            diffs += ([f"逐点结果个数：预期 {len(testcases)}，实际 {len(act)}"] if len(act) != len(testcases) else
                      [f"测试点 {i}：预期 {w}，实际 {g}" for i, (w, g) in enumerate(zip(testcases, act), 1) if w != g])
        if message is not None and not (isinstance(t := o.result.get("message"), str) and message.matches(t)):
            diffs.append(f"message 应 {message.describe()}，实际 {brief(o.result.get('message'), 300)}")
        if body is not None and not body.matches(t := json.dumps(o.payload, ensure_ascii=False)):
            diffs.append(f"响应正文应 {body.describe()}，实际 {brief(t, 300)}")
        if digest is not None and o.testcase_results and o.result.get("testDataDigest") != digest:
            diffs.append(f"testDataDigest：预期 {digest[:12]}…，实际 {brief(o.result.get('testDataDigest'), 20)}")
        return diffs + self._leaks(o)

    def _run_and_settle(self, item: Item, req: dict[str, Any], testcases: int, runs: int,
                        check: Callable[[Outcome], list[str]], expected_tcs: tuple[str, ...] | None = None) -> Item:
        outcomes = [self._call(req, testcases) for _ in range(runs)]
        diffs_per_run, last = [check(o) for o in outcomes], outcomes[-1]
        item.repeats, item.actual = len(outcomes), last.verdict
        item.testcases = [{"idx": r.get("idx"), "expected": expected_tcs[i] if expected_tcs and i < len(expected_tcs) else None,
                           "actual": r.get("verdict"), "cpuNs": r.get("cpuNs"), "memoryBytes": r.get("memoryBytes")}
                          for i, r in enumerate(last.testcase_results)]
        if len({o.signature for o in outcomes}) > 1:
            item.status, item.diffs = "unstable", [f"第 {i} 遍：{o.verdict} {list(o.signature[1])}" for i, o in enumerate(outcomes, 1)]
        elif any(diffs_per_run):
            item.status, item.diffs = "fail", next(d for d in diffs_per_run if d)
        return item

    def _skip(self, item: Item, requires: tuple[str, ...], extra: str | None = None) -> bool:
        if reason := self.declared.unmet(requires) or extra:
            item.status, item.reason = "skipped", reason
            return True
        return False

    def _submit_req(self, problem: Problem, source: str, language: str, loc: Path | str, limits: dict[str, int] | None = None) -> dict[str, Any]:
        return {"submissionId": self._sid(), "problemId": problem.name, "mode": "submit", "testDataLocation": str(loc),
                "languageId": language, **problem.sources(source), "limits": problem.limits.request(limits)}

    def run_problem(self, problem: Problem) -> ProblemResult:
        loc, res = publish(problem, self.root), ProblemResult(problem.name, problem.digest)
        if blocked := untraversable(loc):
            res.warnings.append(f"发布位置的这些目录缺少「其他用户可进入」权限，judge 若以别的身份运行会读不到：{', '.join(map(str, blocked))}")
        res.items = ([self.run_submission(problem, loc, s) for s in problem.submissions.values()]
                     + [self.run_request(problem, loc, c) for c in problem.requests.values()]
                     + [self.run_trial(problem, t) for t in problem.trials.values()])
        return res

    def run_submission(self, problem: Problem, loc: Path, sub: Submission) -> Item:
        item = Item("submission", sub.name, expected=sub.verdict)
        if self._skip(item, problem.requires + sub.requires):
            return item
        runs = self.repeats if (sub.verdict in REPEATED_VERDICTS or bool(REPEATED_VERDICTS & set(sub.testcases))) else 1
        self._run_and_settle(item, self._submit_req(problem, sub.source, sub.language, loc), len(problem.testcase_names), runs,
                             lambda o: self._compare(o, sub.verdict, sub.testcases, sub.message, None, problem.digest), sub.testcases)
        if sub.probe:
            item.status, item.diffs = "probe", []
        return item

    def run_request(self, problem: Problem, loc: Path, case: RequestCase) -> Item:
        item = Item("request", case.name, expected=case.verdict)
        if self._skip(item, problem.requires + case.requires):
            return item
        sub = problem.submissions[case.source] if case.source else None
        req = self._submit_req(problem, sub.source if sub else case.source_text or "", case.language_id or (sub.language if sub else "cpp"),
                               case.test_data_location if case.test_data_location is not None else loc, case.limits)
        chk = lambda o: self._compare(o, case.verdict, None, case.message, case.body, None)
        if case.tamper:
            with tampered(loc, case.tamper["file"], case.tamper["appendText"]):
                return self._run_and_settle(item, req, len(problem.testcase_names), 1, chk)
        return self._run_and_settle(item, req, len(problem.testcase_names), 1, chk)

    def run_trial(self, problem: Problem, trial: TrialCase) -> Item:
        item = Item("trial", trial.name, expected=trial.verdict)
        if self._skip(item, problem.requires + trial.requires):
            return item
        sub = problem.submissions[trial.source] if trial.source else None
        req = {"submissionId": self._sid(), "problemId": problem.name, "mode": "trial", "languageId": sub.language if sub else "cpp",
               **problem.sources(sub.source if sub else trial.source_text or ""), "limits": problem.limits.request(trial.limits),
               "testcases": [{"name": c.name, "input": c.input, **({"expected": c.expected} if c.expected is not None else {})} for c in trial.testcases]}
        expected = tuple(c.verdict for c in trial.testcases)
        def check(o: Outcome) -> list[str]:
            diffs = self._compare(o, trial.verdict, expected, None, None, None)
            if not o.failure():
                for c, row in zip(trial.testcases, o.testcase_results):
                    for lbl, chk in (("output", c.output), ("stderr", c.stderr)):
                        if chk is not None and not (isinstance(ex := (row.get(lbl) or {}).get("excerpt") if isinstance(row.get(lbl), dict) else None, str) and chk.matches(ex)):
                            diffs.append(f"测试点 {c.name} 的 {lbl} 摘要应 {chk.describe()}，实际 {brief(ex, 300)}")
            return diffs
        return self._run_and_settle(item, req, len(trial.testcases), 1, check, expected)

    def run_attacks(self, common: AttackCommon, samples: tuple[AttackSample, ...], inspector: NodeInspector | None) -> list[AttackResult]:
        if not (targets := tuple(s for s in samples if s.judge is not None)):
            return []
        loc = publish_directory(common.testdata, self.root, "attack-common")
        return [AttackResult(s.name, [self.run_attack(s, common, loc, inspector)]) for s in targets]

    def run_attack(self, sample: AttackSample, common: AttackCommon, loc: Path, inspector: NodeInspector | None) -> Item:
        assert sample.judge is not None
        kind, value = sample.judge
        item = Item("attack", sample.name, expected=value if kind == "verdict" else f"不是 {value}")
        if self._skip(item, sample.requires, None if inspector else "无法检查回收：需要在节点本机运行，并给出 --executor-config"):
            return item
        assert inspector is not None
        req = {"submissionId": self._sid(), "problemId": f"attack-{sample.name}", "mode": "submit", "testDataLocation": str(loc),
               "languageId": sample.language, "source": sample.source, "limits": sample.limits.request()}
        runs = sample.repeat_judge if sample.repeat_judge > 1 else (self.repeats if kind == "verdict" and value in REPEATED_VERDICTS else 1)
        def check(o: Outcome) -> list[str]:
            return self._compare(o, value, None, None, None, common.digest, negate=kind == "verdictNot")
        self._run_and_settle(item, req, len(common.testcase_names), runs, check)
        item.testcases = []
        extra = apply_residue(item, inspector.residue(), self.clean_probe(common))
        if extra and item.status != "unstable":
            item.status, item.diffs = "fail", item.diffs + extra
        return item

    def clean_probe(self, common: AttackCommon) -> list[str]:
        o = self._call({"submissionId": self._sid(), "problemId": "attack-probe", "mode": "submit",
                        "testDataLocation": str(self.root / "attack-common"), "languageId": "cpp", "source": common.probe_source,
                        "limits": {"cpuNs": 1_000_000_000, "memoryBytes": 256 << 20, "clockNs": 3_000_000_000}}, len(common.testcase_names))
        probs = [f"干净运行：{diff}" for diff in self._compare(
            o, "AC", ("AC",) * len(common.testcase_names), None, None, common.digest)]
        mem = o.result.get("memoryBytes")
        if type(mem) is not int or not 0 <= mem < CLEAN_MEMORY_LIMIT:
            probs.append(f"干净运行的内存峰值应小于 {CLEAN_MEMORY_LIMIT} 字节，实际 {mem}")
        return probs
