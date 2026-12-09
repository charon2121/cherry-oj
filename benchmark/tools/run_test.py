"""入口脚本 run.py 的端到端测试：覆盖 judge 入口、sandbox 入口与攻击样本。"""

from __future__ import annotations

import json
import socket
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import corpus as lib  # noqa: E402
import fake  # noqa: E402
import run  # noqa: E402
from fake import program  # noqa: E402


def make_mini_corpus(root: Path, spin_expect: dict[str, Any] | None = None) -> None:
    lim = {"cpuNs": 1_000_000_000, "memoryBytes": 1 << 28, "clockNs": 3_000_000_000}
    for rel, ins, outs in (("judge/tiny/testdata", "1 2\n", "3\n"), ("attack-common/testdata", "", "OK\n")):
        (td := root / rel).mkdir(parents=True)
        (td / "1.in").write_text(ins)
        (td / "1.out").write_text(outs)
        fake.write_json(td / "testdata.json", lib.testdata_pack.build(td))
    fake.write_json(root / "judge/tiny/problem.json", {"schemaVersion": 1, "name": "tiny", "title": "t", "seed": 1, "limits": lim, "requires": []})
    (root / "judge/tiny/submissions").mkdir()
    (root / "judge/tiny/submissions/ac.cpp").write_text(program(stdout="3\n"))
    fake.write_json(root / "judge/tiny/expect.json", {"schemaVersion": 1, "requests": {}, "submissions": {"ac": {"verdict": "AC", "testcases": ["AC"], "sandbox": [{"testcase": "1", "facts": {"exitCode": 0}, "stdout": {"equals": "3\n"}}]}}})
    (root / "attack-common/probe.cpp").write_text(program(stdout="OK\n"))
    for name, beh, jcfg, facts in (("spin", dict(facts={"reason": "cpu"}), {"verdict": "TLE"}, {"reason": "cpu"}), ("quiet", dict(facts={"signal": 31, "exitCode": -1}), {"verdictNot": "AC"}, {"signal": 31})):
        (sp := root / "attack" / name).mkdir(parents=True)
        (sp / "sample.cpp").write_text(program(**beh))
        fake.write_json(sp / "manifest.json", {"schemaVersion": 1, "name": name, "language": "cpp", "limits": lim, "judge": jcfg, "sandbox": [{"facts": spin_expect if name == "spin" and spin_expect else facts}], "requires": ["backend:linux"]})
    fake.write_json(root / "corpus.lock", lib.lock_document(lib.load_corpus(root, require_lock=False).digests()))


class RunEndToEndTest(fake.TempCase):
    def setUp(self) -> None:
        super().setUp()
        self.published, self.report_path, self.corpus = self.dir / "published", self.dir / "report.json", lib.load_corpus(fake.REAL_CORPUS)
        self.problem = self.corpus.problems["a-plus-b"]

    def go(self, argv: list[str]) -> tuple[int, str, str]:
        with redirect_stdout(out := StringIO()), redirect_stderr(err := StringIO()):
            return run.main(argv), out.getvalue(), err.getvalue()

    def report(self) -> dict[str, Any]:
        return json.loads(self.report_path.read_text(encoding="utf-8"))

    def statuses(self, problem: str = "a-plus-b") -> dict[str, str]:
        p = next(x for x in self.report()["judge"] if x["name"] == problem)
        return {it["name"]: it["status"] for k in ("submissions", "requests", "trials") for it in p[k]}

    def j_argv(self, url: str, *extra: str, corpus: Path = fake.REAL_CORPUS, select: str | None = "a-plus-b", declare: tuple[str, ...] = ("backend=linux", "languages=cpp")) -> list[str]:
        return ["--judge-url", url, "--published-root", str(self.published), "--corpus", str(corpus), "--report", str(self.report_path), "--declare", *declare, *extra, *(["--select", select] if select else [])]

    def test_judge_exit_codes_tamper_and_whole_corpus(self) -> None:
        loc, ideal = self.published / "a-plus-b", fake.ideal_problem(self.problem, self.published / "a-plus-b")
        ac_src, wa_src, tle_src = (self.problem.submissions[k].source for k in ("ac_iostream", "wa_minus", "tle_loop"))
        seen: dict[str, bytes] = {}
        with fake.FakeJudge(lambda r: (seen.__setitem__("during", (loc / "1.in").read_bytes()), ideal(r))[1] if r["mode"] == "submit" and r["source"] == ac_src and "tampered" in (loc / "1.in").read_text(encoding="utf-8") else ideal(r)) as srv:
            code, out, err = self.go(self.j_argv(srv.url))
            tle, ac = [r for r in srv.requests if r["source"] == tle_src], [r for r in srv.requests if r["source"] == ac_src and r["mode"] == "submit"]
        rep = self.report()
        self.assertEqual((code, err, rep["schemaVersion"], rep["environment"]["corpusDigest"], rep["summary"]["judge"]["ran"]), (0, "", 1, lib.corpus_digest(self.corpus.digests()), 31))
        self.assertTrue(set(self.statuses().values()) == {"pass"} and "攻击样本：0，未覆盖沙箱安全" in out and (len(tle), len(ac), b"tampered" in seen["during"], (loc / "1.in").read_bytes()) == (3, 5, True, (self.problem.testdata / "1.in").read_bytes()))
        calls: list[int] = []
        with fake.FakeJudge(lambda r: (200, fake.judge_result(self.problem, "AC", ("AC", "AC", "AC"))) if r["mode"] == "submit" and r["source"] == wa_src else ideal(r)) as srv:
            code, out, _ = self.go(self.j_argv(srv.url))
        self.assertTrue(code == 1 and self.statuses()["wa_minus"] == "fail" and "wa_minus" in out)
        with fake.FakeJudge(lambda r: (200, fake.judge_result(self.problem, "AC", ("AC", "AC", "AC"))) if r["mode"] == "submit" and r["source"] == tle_src and (calls.append(1) or len(calls) == 2) else ideal(r)) as srv:
            self.assertEqual((self.go(self.j_argv(srv.url))[0], self.statuses()["tle_loop"]), (2, "unstable"))
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.assertEqual(self.go(self.j_argv(f"http://127.0.0.1:{s.getsockname()[1]}"))[0], 3)
        fake.edit_json((bad_root := fake.copy_corpus(self.dir / "bad")) / "corpus.lock", lambda v: v["problems"].__setitem__("a-plus-b", "0" * 64))
        with fake.FakeJudge(ideal) as srv:
            code, _, err = self.go(self.j_argv(srv.url, corpus=bad_root))
            self.assertTrue(code == 3 and "corpus.lock" in err and srv.requests == [] and self.go(self.j_argv(srv.url, select="nope"))[0] == 3)
            self.assertEqual((self.go(self.j_argv(srv.url, declare=("backend=linux", "languages=cpp,python")))[0], self.statuses()["language_not_installed"]), (0, "skipped"))
        for extra in ("strictWhitespace=false", "strictWhitespace=true"):
            with fake.FakeJudge(fake.ideal_corpus(self.corpus, self.published, extra.endswith("true"))) as srv:
                c, _, e = self.go(self.j_argv(srv.url, select=None, declare=("backend=linux", "languages=cpp,c,pypy,java", extra)))
            self.assertEqual((c, e, self.report()["summary"]["judge"]), (0, "", dict(ran=139, passed=139, failed=0, unstable=0, skipped=12, probes=3)))
        self.assertEqual(self.statuses("whitespace")["ws_crlf_strict"], "pass")

    def test_attack_and_sandbox_entries(self) -> None:
        make_mini_corpus(cdir := self.dir / "mini")
        binary, config = fake.install_executor(self.dir / "node", self.dir / "node/boxes", 2)
        (self.dir / "proc").mkdir()
        run_mini = lambda *a, srv=None, corpus=cdir: self.go(["--corpus", str(corpus), "--report", str(self.report_path), "--published-root", str(self.published), "--executor", str(binary), "--executor-config", str(config), "--proc-root", str(self.dir / "proc"), "--declare", "backend=linux", "languages=cpp", *(["--judge-url", srv.url] if srv else []), *a])
        res_of = lambda name: {r["entry"]: r for r in next(s for s in self.report()["attack"] if s["name"] == name)["results"]}
        ideal = lambda c=cdir: fake.FakeJudge(fake.ideal_corpus(lib.load_corpus(c), self.published))
        with ideal() as srv:
            code, out, err = run_mini("--entries", "judge,sandbox", srv=srv)
        self.assertTrue((code, err, self.report()["summary"]["attack"]) == (0, "", {"samples": 2, "ran": 4, "passed": 4, "failed": 0, "unstable": 0, "skipped": 0}) and "攻击样本：2，运行 4" in out)
        self.assertEqual((run_mini("--entries", "sandbox")[0], set(res_of("spin"))), (0, {"sandbox"}))
        make_mini_corpus(broken := self.dir / "broken", spin_expect={"reason": "wall"})
        self.assertEqual((run_mini("--entries", "sandbox", corpus=broken)[0], res_of("spin")["sandbox"]["status"]), (1, "fail"))
        (self.dir / "proc/99").mkdir()
        (self.dir / "proc/99/status").write_text("Uid:\t61100\t61100\t61100\t61100\n")
        with ideal() as srv:
            self.assertEqual((run_mini("--entries", "judge,sandbox", srv=srv)[0], res_of("spin")["judge"]["residue"]["processes"]), (1, 1))
        (self.dir / "proc/99/status").unlink()
        (self.dir / "proc/99").rmdir()
        with ideal() as srv:
            self.assertEqual((run_mini("--executor-config", str(self.dir / "no-such.conf"), srv=srv)[0], res_of("spin")["judge"]["status"]), (0, "skipped"))
        self.assertEqual((run_mini("--entries", "sandbox", "--executor", str(self.dir / "none"))[0], run_mini("--entries", "sandbox", "--select", "spin")[0], [s["name"] for s in self.report()["attack"]], run_mini("--entries", "sandbox", "--declare", "backend=devhost")[0], res_of("spin")["sandbox"]["status"]), (3, 0, ["spin"], 0, "skipped"))


if __name__ == "__main__":
    unittest.main()
