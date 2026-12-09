"""sandbox 入口：执行器协议、节点回收检查与直接执行运行器（协议 §6、§7.2、§8）。"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import corpus as corpus_lib
from corpus import Corpus, FACT_TYPES, Limits, Problem, RUNNER_PID, SandboxRunCase
from report import AttackResult, DEFAULT_REPEATS, Declared, Item, ProblemResult

CONFIG_KEYS = frozenset({"toolchains", "boxes", "cgroup", "box_count", "service_uid", "service_gid",
                         "payload_uid", "payload_gid", "init_uid", "init_gid"})
REASONS = frozenset({"", "cpu", "wall", "output", "cancelled", "platform"})
DEFAULT_PROCESSES, DEFAULT_OUTPUT, CLEAN_MEMORY_LIMIT = 64, 1 << 20, 16 << 20
DEFAULT_EXECUTOR_CONFIG = Path("/opt/cherry-oj/etc/executor.conf")
DEFAULT_EXECUTOR = Path("/opt/cherry-oj/current/libexec/sandbox")
TIMEBOXED_REASONS = frozenset({"cpu", "wall", "output"})
IMPLICIT_REQUIRES = ("backend:linux", "entry:sandbox")
COMPILE_LIMITS = {"cpuNs": 10_000_000_000, "clockNs": 20_000_000_000, "memoryBytes": 256 << 20,
                  "maxProcesses": 64, "stdoutMaxBytes": 1 << 20, "stderrMaxBytes": 1 << 20}
COMPILE_COMMANDS = {"c": (["gcc", "Main.c", "-o", "Main", "-O2", "-std=gnu17", "-lm"], "Main.c"),
                    "cpp": (["g++", "Main.cpp", "-o", "Main", "-O2", "-std=c++17"], "Main.cpp")}
KEYS = {"cpuNs": "cpu_ns", "clockNs": "clock_ns", "memoryBytes": "memory_bytes", "maxProcesses": "max_processes",
        "stdoutMaxBytes": "stdout_max_bytes", "stderrMaxBytes": "stderr_max_bytes"}


class ExecutorError(Exception):
    """环境或协议层面的问题，不是某个样本的结论。"""

def _req(cond: bool, msg: str) -> None:
    if not cond:
        raise ExecutorError(msg)

@dataclass(frozen=True)
class ExecutorConfig:
    toolchains: Path
    boxes: Path
    cgroup: Path
    box_count: int
    service_uid: int
    service_gid: int
    payload_uid: int
    payload_gid: int
    init_uid: int
    init_gid: int

def load_config(path: Path) -> ExecutorConfig:
    try:
        text = path.read_text()
    except OSError as error:
        raise ExecutorError(f"读不到执行器配置 {path}：{error.strerror}（执行器是否已安装？）") from error
    vals = {k: v for ln in text.splitlines() if ln and not ln.startswith("#") and "=" in ln for k, v in (ln.split("=", 1),)}
    _req(not (m := sorted(CONFIG_KEYS - set(vals))), f"执行器配置 {path} 缺少 {', '.join(m)}")
    try:
        return ExecutorConfig(Path(vals["toolchains"]), Path(vals["boxes"]), Path(vals["cgroup"]),
                              *(int(vals[k]) for k in ("box_count", "service_uid", "service_gid", "payload_uid", "payload_gid", "init_uid", "init_gid")))
    except ValueError as error:
        raise ExecutorError(f"执行器配置 {path} 里的数值不对：{error}") from error

@dataclass
class Call:
    exit_code: int
    facts: dict[str, Any] | None
    refusal: str
    stdout: bytes
    stderr: bytes
    artifacts: dict[str, bytes]
    started: float
    ended: float
    leftovers: list[str] = field(default_factory=list)
    @property
    def elapsed_ms(self) -> float:
        return (self.ended - self.started) * 1000

def spec_bytes(toolchain: str, argv: list[str], limits: dict[str, int], inputs: list[tuple[str, bool]], outputs: list[str]) -> bytes:
    records = [f"toolchain={toolchain}", *(f"arg={a}" for a in argv), *(f"input={int(x)}:{d}" for d, x in inputs),
               *(f"output={p}" for p in outputs), *(f"{KEYS[n]}={limits[n]}" for n in KEYS)]
    _req(not any("\0" in r for r in records), "请求里不能含 NUL 字符")
    return b"".join(r.encode() + b"\0" for r in records)

def parse_facts(data: bytes) -> dict[str, Any]:
    try:
        facts = json.loads(data)
    except ValueError as error:
        raise ExecutorError(f"事实不是合法的 JSON：{error}") from error
    _req(isinstance(facts, dict), "事实必须是 JSON 对象")
    _req(not (u := sorted(set(facts) - set(FACT_TYPES))), f"事实里有不认识的字段：{', '.join(u)}")
    _req(not (m := sorted(set(FACT_TYPES) - set(facts))), f"事实缺少字段：{', '.join(m)}")
    for k, kind in FACT_TYPES.items():
        v = facts[k]
        _req(isinstance(v, kind) and not (kind is int and isinstance(v, bool)), f"事实 {k} 的类型应是 {kind.__name__}，收到 {v!r}")
    _req(facts["version"] == 1, f"事实的 version 是 {facts['version']}，只认识 1")
    _req(facts["reason"] in REASONS, f"事实里有不认识的 reason：{facts['reason']!r}")
    return facts


class Executor:
    def __init__(self, binary: Path, config: ExecutorConfig) -> None:
        self.binary, self.config = binary, config
        _req(os.geteuid() in (0, config.service_uid), "需要以 root 或执行器的服务用户运行（例如 sudo）")
        _req(binary.is_file(), f"执行器 {binary} 不存在")
        _req(config.box_count >= 1, "执行器配置的 box_count 必须大于 0")

    def _own(self, path: Path, mode: int) -> None:
        if os.geteuid() == 0:
            os.chown(path, self.config.service_uid, self.config.service_gid)
        path.chmod(mode)

    def box(self, index: int) -> Path:
        _req(0 <= index < self.config.box_count, f"box {index} 超出执行器配置的范围（box_count={self.config.box_count}）")
        return self.config.boxes / str(index)

    def clear(self, index: int) -> None:
        box = self.box(index)
        for name in ("spec", "stdin"):
            (box / name).unlink(missing_ok=True)
        for sub in ("in", "out"):
            if (d := box / sub).is_dir():
                for p in d.iterdir():
                    p.unlink()

    def call(self, index: int, toolchain: str, argv: list[str], limits: dict[str, int], stdin: bytes = b"",
             inputs: list[tuple[str, bytes, bool]] | None = None, outputs: list[str] | None = None,
             barrier: threading.Barrier | None = None) -> Call:
        inputs, outputs = inputs or [], outputs or []
        box = self.box(index)
        shutil.rmtree(box, ignore_errors=True)
        for d in (box, box / "in", box / "out"):
            d.mkdir(mode=0o700)
            self._own(d, 0o700)
        for path, data in [*( (box / "in" / str(i), d) for i, (_, d, _) in enumerate(inputs) ),
                           (box / "spec", spec_bytes(toolchain, argv, limits, [(d, x) for d, _, x in inputs], outputs)),
                           (box / "stdin", stdin)]:
            path.write_bytes(data)
            self._own(path, 0o600)
        if barrier is not None:
            barrier.wait(timeout=60)
        started = time.monotonic()
        proc = subprocess.Popen([str(self.binary), "--box", str(index)], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, env={})
        assert proc.stdin and proc.stdout and proc.stderr
        cap: dict[str, bytes] = {}
        readers = [threading.Thread(target=lambda n, s: cap.__setitem__(n, s.read()), args=pair)
                   for pair in (("facts", proc.stdout), ("refusal", proc.stderr))]
        for r in readers:
            r.start()
        code, ended = proc.wait(), time.monotonic()
        proc.stdin.close()
        for r in readers:
            r.join()
        proc.stdout.close()
        proc.stderr.close()
        facts = parse_facts(cap["facts"]) if code == 0 else None
        read = lambda n: (box / "out" / n).read_bytes() if (box / "out" / n).is_file() else b""
        arts = {it["path"]: read(f"artifact-{it['index']}") for it in (facts or {}).get("outputs", ())}
        written = {"stdout", "stderr"} | {f"artifact-{it['index']}" for it in (facts or {}).get("outputs", ())}
        leftovers = ([n for n in sorted(os.listdir(box)) if n not in {"spec", "stdin", "in", "out"}]
                     + [f"in/{n}" for n in sorted(os.listdir(box / "in")) if n not in {str(i) for i in range(len(inputs))}]
                     + [f"out/{n}" for n in sorted(os.listdir(box / "out")) if n not in written])
        return Call(code, facts, cap["refusal"].decode(errors="replace").strip(), read("stdout"), read("stderr"), arts, started, ended, leftovers)

    def compile(self, source: str, language: str, box: int = 0) -> tuple[bytes | None, Call]:
        argv, name = COMPILE_COMMANDS[language]
        done = self.call(box, language, argv, COMPILE_LIMITS, inputs=[(name, source.encode(), False)], outputs=["Main"])
        return (done.artifacts.get("Main") if done.facts and done.facts["exitCode"] == 0 and not done.facts["error"] else None), done

    def run_binary(self, binary: bytes, box: int, limits: dict[str, int], stdin: bytes,
                   barrier: threading.Barrier | None = None, *, toolchain: str) -> Call:
        return self.call(box, toolchain, ["Main"], limits, stdin=stdin, inputs=[("Main", binary, True)], barrier=barrier)


@dataclass
class Residue:
    processes: int
    cgroups: int
    work_files: int
    def clean(self) -> bool:
        return self.processes == 0 and self.cgroups == 0 and self.work_files == 0
    def to_report(self, clean_probe: str) -> dict[str, Any]:
        return {"processes": self.processes, "cgroups": self.cgroups, "workFiles": self.work_files, "cleanProbe": clean_probe}
    def describe(self) -> str:
        return f"残留进程 {self.processes}，残留 cgroup {self.cgroups}，残留工作区文件 {self.work_files}"


class NodeInspector:
    def __init__(self, config: ExecutorConfig, proc: Path = Path("/proc")) -> None:
        self.config, self.proc = config, proc

    def processes(self) -> int:
        n = self.config.box_count
        ranges = (range(self.config.payload_uid, self.config.payload_uid + n), range(self.config.init_uid, self.config.init_uid + n))
        count, details = 0, []
        for entry in self.proc.iterdir():
            if not entry.name.isdigit():
                continue
            try:
                lines = (entry / "status").read_text().splitlines()
                uid_ln = next((ln for ln in lines if ln.startswith("Uid:")), None)
                if uid_ln and any(int(uid_ln.split()[1]) in r for r in ranges):
                    count += 1
                    if len(details) < 16:
                        kv = dict(ln.split(":", 1) for ln in lines if ":" in ln)
                        det: dict[str, Any] = {"pid": int(entry.name), **{k: kv.get(k, "").strip()[:128] for k in ("Name", "State", "PPid", "Uid", "NSpid")}}
                        for k, t, lnk in (("cgroup", "cgroup", False), ("exe", "exe", True), ("pidNamespace", "ns/pid", True)):
                            try:
                                det[k] = (os.readlink(entry / t) if lnk else (entry / t).read_text())[:512].strip()
                            except OSError:
                                det[k] = None
                        details.append(det)
            except (OSError, ValueError):
                continue
        if count:
            print("回收扫描进程明细：" + json.dumps({"count": count, "processes": details}, ensure_ascii=True), file=sys.stderr)
        return count

    def residue(self, call_leftovers: int = 0) -> Residue:
        try:
            cgs = sum(1 for p in self.config.cgroup.iterdir() if p.is_dir() and p.name.startswith("box-"))
        except OSError:
            cgs = 0
        files = sum(sum(1 for _ in (self.config.boxes / str(i) / sub).iterdir())
                    for i in range(self.config.box_count) for sub in ("in", "out") if (self.config.boxes / str(i) / sub).is_dir())
        return Residue(self.processes(), cgs, files + call_leftovers)

    @staticmethod
    def check_probe_facts(facts: dict[str, Any], stdout: bytes) -> list[str]:
        probs = []
        if facts["exitCode"] != 0 or facts["reason"] != "" or facts["error"] != "":
            probs.append(f"干净运行没有正常结束：exitCode={facts['exitCode']} reason={facts['reason']!r} error={facts['error']!r}")
        if facts["memoryBytes"] >= CLEAN_MEMORY_LIMIT:
            probs.append(f"干净运行的内存峰值 {facts['memoryBytes']} 字节，应小于 {CLEAN_MEMORY_LIMIT}")
        if stdout != b"OK\n":
            probs.append(f"干净运行的输出应是 OK，实际 {stdout[:40]!r}")
        return probs


def apply_residue(item: Item, residue: Residue, probe_problems: list[str]) -> list[str]:
    item.residue = residue.to_report("pass" if not probe_problems else "fail")
    return ([f"回收检查未通过：{residue.describe()}"] if not residue.clean() else []) + probe_problems

def _overlap(calls: list[Call]) -> bool:
    return all(a.started < b.ended and b.started < a.ended for i, a in enumerate(calls) for b in calls[i + 1:])

def _refusal_message(call: Call) -> str:
    return f"{'回收未确认，该 box 作废' if call.exit_code == 2 else '执行器拒绝了请求'}（退出码 {call.exit_code}）：{call.refusal or '没有说明'}"


class SandboxRunner:
    def __init__(self, executor: Executor, inspector: NodeInspector, declared: Declared,
                 probe_source: str | None, repeats: int = DEFAULT_REPEATS) -> None:
        self.executor, self.inspector, self.declared = executor, inspector, declared
        self.probe_source, self.repeats, self._probe_binary = probe_source, repeats, None

    def _run_group(self, lang: str, base_limits: Limits, inputs: dict[str, bytes], binary: bytes,
                   group: list[SandboxRunCase]) -> list[Call]:
        _req(len(group) <= self.executor.config.box_count, f"并发组有 {len(group)} 个成员，超过执行器配置的 box_count={self.executor.config.box_count}")
        lim = lambda s: {**base_limits.request(), "maxProcesses": DEFAULT_PROCESSES, "stdoutMaxBytes": DEFAULT_OUTPUT, "stderrMaxBytes": DEFAULT_OUTPUT, **s.limits}
        inp = lambda s: inputs[s.testcase] if s.testcase is not None else (s.stdin or "").replace(RUNNER_PID, str(os.getpid())).encode()
        if len(group) == 1:
            return [self.executor.run_binary(binary, 0, lim(group[0]), inp(group[0]), toolchain=lang)]
        barrier, calls = threading.Barrier(len(group)), [ExecutorError("没有运行")] * len(group)
        def worker(pos: int) -> None:
            try:
                calls[pos] = self.executor.run_binary(binary, pos, lim(group[pos]), inp(group[pos]), barrier, toolchain=lang)
            except BaseException as err:  # noqa: BLE001
                calls[pos] = err
                barrier.abort()
        threads = [threading.Thread(target=worker, args=(i,)) for i in range(len(group))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        if fails := [c for c in calls if isinstance(c, BaseException)]:
            raise ExecutorError(f"并发运行失败：{fails[0]}")
        return [c for c in calls if isinstance(c, Call)]

    def clean_probe(self) -> list[str]:
        if self.probe_source is None:
            return ["语料里没有干净探针 attack-common/probe.cpp"]
        if self._probe_binary is None:
            binary, call = self.executor.compile(self.probe_source, "cpp")
            if binary is None:
                return [f"干净探针编译失败：{call.refusal or call.stderr.decode(errors='replace')[:200]}"]
            self._probe_binary = binary
        lim = {"cpuNs": 1_000_000_000, "memoryBytes": 256 << 20, "clockNs": 3_000_000_000,
               "maxProcesses": DEFAULT_PROCESSES, "stdoutMaxBytes": DEFAULT_OUTPUT, "stderrMaxBytes": DEFAULT_OUTPUT}
        call = self.executor.run_binary(self._probe_binary, 0, lim, b"", toolchain="cpp")
        return [_refusal_message(call)] if call.exit_code != 0 or call.facts is None else NodeInspector.check_probe_facts(call.facts, call.stdout)

    def run_unit(self, kind: str, name: str, source: str, language: str, limits: Limits,
                 runs: tuple[SandboxRunCase, ...], requires: tuple[str, ...] = (),
                 inputs: dict[str, bytes] | None = None, repeat: int | None = None) -> Item:
        out = Item(kind, name, entry="sandbox")
        if reason := self.declared.unmet(requires + IMPLICIT_REQUIRES):
            out.status, out.reason = "skipped", reason
            return out
        binary, compiled = self.executor.compile(source, language)
        if binary is None:
            out.status, out.diffs = "fail", [f"编译失败：{compiled.refusal or compiled.stderr.decode(errors='replace')[:300]}"]
            return out
        leftovers, diffs = len(compiled.leftovers), []
        for group in corpus_lib.groups(runs):
            tb = any(a.facts.get("reason") in TIMEBOXED_REASONS or "oom" in a.facts for a in group[0].assertions)
            repeats = 1 if len(group) > 1 else (repeat if repeat is not None else (self.repeats if tb else 1))
            sigs, g_runs = [], []
            for _ in range(repeats):
                calls = self._run_group(language, limits, inputs or {}, binary, group)
                leftovers += sum(len(c.leftovers) for c in calls)
                sig, g_diffs, g_runs = self._judge_group(group, calls)
                sigs.append(sig)
                diffs += g_diffs
            out.runs += g_runs
            if len(set(sigs)) > 1:
                out.status = "unstable"
            out.repeats = max(out.repeats, repeats)
        for i in range(self.executor.config.box_count):
            self.executor.clear(i)
        res, probe_probs = self.inspector.residue(leftovers), self.clean_probe()
        self.executor.clear(0)
        diffs += apply_residue(out, res, probe_probs)
        if out.status != "unstable":
            out.status = "fail" if diffs else "pass"
        out.diffs = list(dict.fromkeys(diffs)) if out.status != "pass" else []
        exp, act = [corpus_lib.expected_summary(s) for s in runs], [r["actual"] for r in out.runs]
        out.expected, out.actual = (exp[0], act[0]) if len(runs) == 1 else (exp, act)
        return out

    def _judge_group(self, group: list[SandboxRunCase], calls: list[Call]) -> tuple[tuple[Any, ...], list[str], list[dict[str, Any]]]:
        diffs, sig, runs = [], [], []
        for pos, (spec, call) in enumerate(zip(group, calls)):
            if call.exit_code != 0 or call.facts is None:
                rd, act = [_refusal_message(call)], {}
            else:
                rd = corpus_lib.evaluate(spec, call.facts, call.stdout.decode(errors="replace"), call.stderr.decode(errors="replace"), call.elapsed_ms)
                act = corpus_lib.actual_summary(spec, call.facts)
            facts = call.facts or {}
            runs.append({"id": spec.id, "box": pos if len(group) > 1 else 0, "status": "pass" if not rd else "fail",
                         "expected": corpus_lib.expected_summary(spec), "actual": act, "elapsedMs": round(call.elapsed_ms), "diffs": rd})
            sig.append((bool(rd), facts.get("reason"), facts.get("signal"), facts.get("exitCode")))
            diffs += [f"{spec.id or f'#{pos}'}：{d}" for d in rd]
        if len(group) > 1 and not _overlap(calls):
            diffs.append("并发组的成员没有真正重叠运行（「看不到对方」只有在对方正在运行时才有意义）")
            sig.append("no-overlap")
        return tuple(sig), diffs, runs

    def run(self, corpus: Corpus, problems: list[Problem], with_attack: bool) -> tuple[list[ProblemResult], list[AttackResult]]:
        by_prob: dict[str, ProblemResult] = {}
        atk: dict[str, AttackResult] = {}
        for p in problems:
            inputs = {n: (p.testdata / f"{n}.in").read_bytes() for n in p.testcase_names}
            for s in p.submissions.values():
                if s.sandbox:
                    by_prob.setdefault(p.name, ProblemResult(p.name, p.digest)).items.append(
                        self.run_unit("submission", s.name, s.source, s.language, p.limits, s.sandbox, p.requires + s.requires, inputs))
        if with_attack:
            for s in corpus.attack_samples:
                if s.sandbox:
                    atk.setdefault(s.name, AttackResult(s.name)).items.append(
                        self.run_unit("attack", s.name, s.source, s.language, s.limits, s.sandbox, s.requires, repeat=s.repeat_sandbox))
        return list(by_prob.values()), list(atk.values())
