"""sandbox 执行器协议、节点回收检查与 sandbox 入口运行器的单元测试。"""

from __future__ import annotations

import json
import time
import unittest
from contextlib import redirect_stderr
from io import StringIO
from typing import Any

import corpus as lib
import fake
import sandbox as sb
from fake import program
from report import Declared

LIMITS, PROBE, LINUX = lib.Limits(1_000_000_000, 1 << 28, 3_000_000_000), program(stdout="OK\n"), Declared(backend="linux", languages=("cpp",), entries=("sandbox",))


class SandboxTest(fake.TempCase):
    def setUp(self) -> None:
        super().setUp()
        self.proc = self.dir / "proc"
        self.proc.mkdir()
        binary, config = fake.install_executor(self.dir, self.dir / "boxes", 2)
        self.config = sb.load_config(config)
        self.executor, self.inspector = sb.Executor(binary, self.config), sb.NodeInspector(self.config, self.proc)

    def run_sample(self, source: str, runs: list[dict[str, Any]], *, declared: Declared = LINUX, probe: str | None = PROBE, requires: tuple[str, ...] = (), repeat: int | None = None) -> Any:
        return sb.SandboxRunner(self.executor, self.inspector, declared, probe, 3).run_unit("attack", "sample", source, "cpp", LIMITS, lib.parse_sandbox_run_cases(runs, "t", None), requires, repeat=repeat)

    def test_executor_protocol_config_and_calls(self) -> None:
        base = {"version": 1, "exitCode": 0, "signal": 0, "cpuNs": 1, "memoryBytes": 1, "clockNs": 1, "reason": "", "oom": 0, "oomKill": 0, "memoryMaxEvents": 0, "pidsMaxEvents": 0, "cancelled": False, "outputExceeded": False, "stdoutBytes": 0, "stderrBytes": 0, "outputs": [], "error": ""}
        enc = lambda d: json.dumps(d).encode()
        self.assertEqual(sb.parse_facts(enc(base))["version"], 1)
        for data, txt in ((b"not json", "合法的 JSON"), (b"[]", "JSON 对象"), (enc({**base, "version": 2}), "version"), (enc({**base, "reason": "mystery"}), "reason"), (enc({**base, "exitCode": True}), "类型"), (enc({**base, "extra": 1}), "不认识的字段"), (enc({k: v for k, v in base.items() if k != "oom"}), "缺少字段")):
            with self.assertRaises(sb.ExecutorError) as c:
                sb.parse_facts(data)
            self.assertIn(txt, str(c.exception))
        lim = {"cpuNs": 1, "memoryBytes": 2, "clockNs": 3, "maxProcesses": 4, "stdoutMaxBytes": 5, "stderrMaxBytes": 6}
        raw = sb.spec_bytes("cpp", ["g++", "Main.cpp"], lim, [("Main.cpp", False), ("Main", True)], ["Main"])
        self.assertTrue(raw.endswith(b"\0") and raw[:-1].split(b"\0") == [b"toolchain=cpp", b"arg=g++", b"arg=Main.cpp", b"input=0:Main.cpp", b"input=1:Main", b"output=Main", b"cpu_ns=1", b"clock_ns=3", b"memory_bytes=2", b"max_processes=4", b"stdout_max_bytes=5", b"stderr_max_bytes=6"])
        (self.dir / "partial").write_text("boxes=/x\n")
        for fn in (lambda: sb.spec_bytes("cpp", ["a\0b"], lim, [], []), lambda: sb.load_config(self.dir / "none"), lambda: sb.load_config(self.dir / "partial"), lambda: self.executor.box(2)):
            with self.assertRaises(sb.ExecutorError):
                fn()
        rlim = {"cpuNs": 1_000_000_000, "memoryBytes": 1 << 28, "clockNs": 3_000_000_000, "maxProcesses": 64, "stdoutMaxBytes": 1 << 20, "stderrMaxBytes": 1 << 20}
        b1, _ = self.executor.compile(program(stdout="hi\n", stderr="note\n"), "cpp")
        assert b1 is not None
        ran = self.executor.run_binary(b1, 0, rlim, b"stdin-text", toolchain="cpp")
        self.assertEqual((ran.exit_code, ran.stdout, ran.stderr, ran.leftovers, fake.executor_calls(self.dir)[1]["stdin"]), (0, b"hi\n", b"note\n", [], "stdin-text"))
        nb, ce = self.executor.compile("COMPILE_ERROR", "cpp")
        self.assertTrue(nb is None and ce.facts and ce.facts["exitCode"] == 1 and "COMPILE_ERROR" in ce.stderr.decode())
        self.executor.clear(0)
        self.assertEqual((sorted(p.name for p in self.executor.box(0).iterdir()), list((self.executor.box(0) / "out").iterdir())), (["in", "out"], []))

    def test_runner_residue_probe_concurrency_and_corpus(self) -> None:
        ok = self.run_sample(program(facts={"reason": "cpu", "cpuNs": 1_100_000_000}, stdout="x"), [{"facts": {"reason": "cpu", "cpuNs": {"ge": 1_000_000_000}}}])
        self.assertEqual((ok.status, ok.diffs, ok.entry, ok.repeats, ok.residue), ("pass", [], "sandbox", 3, {"processes": 0, "cgroups": 0, "workFiles": 0, "cleanProbe": "pass"}))
        self.assertIn("'wall'", self.run_sample(program(facts={"reason": "wall"}), [{"facts": {"reason": "cpu"}}]).diffs[0])
        self.run_sample(program(), [{"limits": {"memoryBytes": 64 << 20, "maxProcesses": 8}, "stdin": "left ${runnerPid}\n", "facts": {"exitCode": 0}}])
        last_main = [c for c in fake.executor_calls(self.dir) if c["arg"] == ["Main"]][-2]
        self.assertTrue(last_main["limits"]["max_processes"] == 8 and last_main["stdin"].startswith("left ") and last_main["stdin"][5:-1].isdigit())
        self.assertIn("编译失败", self.run_sample("COMPILE_ERROR", [{"facts": {"exitCode": 0}}]).diffs[0])
        self.assertEqual(self.run_sample(program(), [{"facts": {"exitCode": 0}}], declared=Declared(backend="devhost", entries=("sandbox",)), requires=("backend:linux",)).status, "skipped")
        self.assertIn("entry:sandbox", self.run_sample(program(), [{"facts": {"exitCode": 0}}], declared=Declared(backend="linux", entries=("judge",))).reason)
        self.assertTrue("拒绝" in self.run_sample(program(exit=1), [{"facts": {"exitCode": 0}}]).diffs[0] and "作废" in self.run_sample(program(exit=2), [{"facts": {"exitCode": 0}}]).diffs[0])
        self.assertEqual(self.run_sample(program(), [{"facts": {"exitCode": 0}}], repeat=5).repeats, 5)
        (p := self.proc / "4242").mkdir()
        (p / "status").write_text("Name:\tMain\nState:\tZ (zombie)\nPPid:\t17\nUid:\t61100\t61100\t61100\t61100\nNSpid:\t4242\t2\n")
        (p / "cgroup").write_text("0::/sandbox/jobs/box-0\n")
        (p / "exe").symlink_to("/work/Main")
        (p / "environ").write_text("private-env")
        (self.proc / "7").mkdir()
        (self.proc / "7/status").write_text("Uid:\t61401\t0\t0\t0\n")
        with redirect_stderr(out := StringIO()):
            self.assertEqual(self.inspector.processes(), 2)
        self.assertNotIn("private-", out.getvalue())
        (self.config.cgroup / "box-0").mkdir()
        with redirect_stderr(StringIO()):
            res = self.run_sample(program(leftover=True), [{"facts": {"exitCode": 0}}])
        self.assertEqual((res.status, res.residue["processes"], res.residue["cgroups"], res.residue["workFiles"]), ("fail", 2, 1, 1))
        for d in (p, self.proc / "7", self.config.cgroup / "box-0"):
            for f in d.iterdir():
                f.unlink()
            d.rmdir()
        for probe, txt in ((program(stdout="OK\n", facts={"memoryBytes": 20 << 20}), "内存峰值"), (program(stdout="NOPE\n"), "输出应是 OK"), (None, "没有干净探针")):
            r = self.run_sample(program(), [{"facts": {"exitCode": 0}}], probe=probe)
            self.assertTrue(r.status == "fail" and r.residue["cleanProbe"] == "fail" and any(txt in d for d in r.diffs))
        cr = self.run_sample(program(sleep=0.2), [{"id": "left", "concurrent": ["right"], "stdin": "left", "facts": {"exitCode": 0}}, {"id": "right", "concurrent": ["left"], "stdin": "right", "facts": {"exitCode": 0}}])
        self.assertEqual((cr.status, cr.diffs, [r["box"] for r in cr.runs]), ("pass", [], [0, 1]))
        with self.assertRaises(sb.ExecutorError):
            self.run_sample(program(), [{"id": n, "concurrent": [m for m in "abc" if m != n], "facts": {"exitCode": 0}} for n in "abc"])
        t, mk = time.monotonic(), lambda s, e: sb.Call(0, {}, "", b"", b"", {}, s, e)
        self.assertEqual([sb._overlap(x) for x in ([mk(t, t + 1), mk(t + 0.5, t + 1.5)], [mk(t, t + 1), mk(t + 1.1, t + 2)])], [True, False])
        corpus = lib.load_corpus(fake.REAL_CORPUS)
        probs, atks = sb.SandboxRunner(self.executor, self.inspector, Declared(backend="devhost", entries=("sandbox",)), PROBE).run(corpus, list(corpus.problems.values()), True)
        self.assertTrue(len(atks) == len(corpus.attack_samples) and {("a-plus-b", "re_abort"), ("a-plus-b", "ac_iostream")} <= {(x.name, i.name) for x in probs for i in x.items})


if __name__ == "__main__":
    unittest.main()
