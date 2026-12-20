"""judge 入口、发布、声明解析与报告退出码的单元测试。"""

from __future__ import annotations

import os
import stat
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import corpus as lib
import fake
import judge as judge_lib
import report
from report import Declared, Item, ProblemResult, parse_declared
from sandbox import NodeInspector, Residue


class JudgeTest(fake.TempCase):
    def setUp(self) -> None:
        super().setUp()
        self.root, self.problem = self.dir / "published", lib.load_corpus(fake.REAL_CORPUS).problems["a-plus-b"]
        self.ideal = fake.ideal_problem(self.problem, self.root / "a-plus-b")

    def run_with(self, respond: fake.Respond, declared: Declared | None = None, only: set[str] | None = None) -> dict[str, Item]:
        with fake.FakeJudge(respond) as srv:
            res = judge_lib.JudgeRunner(judge_lib.JudgeClient(srv.url), self.root, declared or Declared(backend="linux", languages=("cpp",)), 3, "t").run_problem(self.problem)
        return {it.name: it for it in res.items if only is None or it.name in only}

    def test_declared_requires_exit_codes_and_publish(self) -> None:
        d = parse_declared(["backend=linux", "strictWhitespace=true", "languages=cpp,python"], ("judge",))
        self.assertEqual((d.backend, d.strict_whitespace, d.languages, d.reveal_expected), ("linux", True, ("cpp", "python"), False))
        for bad in (["backend"], ["strictWhitespace=maybe"], ["colour=red"]):
            with self.assertRaises(ValueError):
                parse_declared(bad, ("judge",))
        for dec, tags, want in ((Declared(), ("backend:linux",), "backend"), (Declared(backend="linux"), ("backend:linux",), None),
                                (Declared(strict_whitespace=False), ("strictWhitespace:true",), "strictWhitespace"), (Declared(languages=("cpp",)), ("noLanguage:python",), None),
                                (Declared(languages=("cpp", "python")), ("noLanguage:python",), "python"), (Declared(), ("entry:sandbox",), "entry:sandbox")):
            self.assertIsNone(dec.unmet(tags)) if want is None else self.assertIn(want, dec.unmet(tags) or "")
        of = lambda *st: [ProblemResult("p", "d", [Item("submission", f"s{i}", status=s) for i, s in enumerate(st)])]
        self.assertEqual((report.exit_code(of("pass", "skipped", "probe")), report.exit_code(of("pass", "unstable")), report.exit_code(of("unstable", "fail"))), (0, 2, 1))
        loc = judge_lib.publish(self.problem, self.dir / "pub")
        self.assertTrue(stat.S_IMODE(loc.stat().st_mode) == 0o755 and all(stat.S_IMODE(p.stat().st_mode) == 0o644 for p in loc.iterdir()))
        with self.assertRaises(judge_lib.PublishError):
            judge_lib.publish(self.problem, Path("relative"))
        (closed := self.dir / "closed").mkdir()
        os.chmod(closed, 0o750)
        self.addCleanup(os.chmod, closed, 0o755)
        self.assertIn(closed, judge_lib.untraversable(closed / "child"))
        (f := self.dir / "1.in").write_bytes(b"3 5\n")
        with self.assertRaises(RuntimeError):
            with judge_lib.tampered(self.dir, "1.in", "x"):
                self.assertEqual(f.read_bytes(), b"3 5\nx")
                raise RuntimeError
        self.assertEqual(f.read_bytes(), b"3 5\n")

    def test_negative_assertions_require_a_valid_submit_result(self) -> None:
        corpus = lib.load_corpus(fake.REAL_CORPUS)
        common = corpus.attack_common
        assert common is not None
        sample = next(s for s in corpus.attack_samples if s.judge == ("verdictNot", "AC"))
        inspector = Mock(spec=NodeInspector)
        inspector.residue.return_value = Residue(0, 0, 0)
        good = fake.ideal_corpus(corpus, self.root)
        loc = self.root / "attack-common"
        valid = {"verdict": "WA", "testDataDigest": common.digest, "testcaseResults": [{"idx": 1, "verdict": "WA"}]}
        invalid = (
            {}, {"verdict": "FUTURE"}, {"verdict": "RAN"}, {"verdict": []}, {"verdict": "AC", "score": 100},
            {**valid, "testDataDigest": "0" * 64}, {**valid, "score": False}, {**valid, "testcaseResults": 1},
            *({**valid, "testcaseResults": [{"idx": 1, "verdict": value}]} for value in ("RAN", "FUTURE", "AC")),
            {**valid, "testcaseResults": [{"idx": True, "verdict": "WA"}]},
        )
        def respond(req: dict[str, Any]) -> tuple[int, Any]:
            return good(req) if req["problemId"] == "attack-probe" else (200, payload)
        with fake.FakeJudge(respond) as srv:
            runner = judge_lib.JudgeRunner(judge_lib.JudgeClient(srv.url), self.root, Declared(backend="linux"))
            for payload in (*invalid, valid):
                with self.subTest(payload=payload):
                    item = runner.run_attack(sample, common, loc, inspector)
                    self.assertEqual(item.status, "pass" if payload is valid else "fail", item.diffs)

    def test_leaks_probe_and_failure_modes(self) -> None:
        wa_src = self.problem.submissions["wa_minus"].source
        def leaky(req: dict[str, Any]) -> tuple[int, Any]:
            st, pl = self.ideal(req)
            if req["mode"] == "submit" and req["source"] == wa_src:
                for row in pl["testcaseResults"]:
                    if row["verdict"] == "WA":
                        row["diff"]["want"] = "8"
            return st, pl
        wa = self.run_with(leaky, only={"wa_minus"})["wa_minus"]
        self.assertTrue(wa.status == "fail" and any("want" in d for d in wa.diffs) and self.run_with(leaky, Declared(backend="linux", languages=("cpp",), reveal_expected=True), {"wa_minus"})["wa_minus"].status == "pass")
        mut = lambda fn: lambda r: fn(r, *self.ideal(r))
        for resp, only, expected in (
            (mut(lambda r, s, p: (s, {**p, "testDataDigest": "0" * 64} if r["mode"] == "submit" and "testDataDigest" in p else p)), {"ac_iostream"}, "testDataDigest"),
            (lambda _: (500, {"error": "boom"}), {"ac_iostream", "unknown_language"}, "HTTP 500"),
            (mut(lambda r, s, p: (s, {k: v for k, v in p.items() if k != "message"})), {"ce_marker", "unknown_language"}, "message"),
            (mut(lambda r, s, p: (s, {**p, "testcaseResults": p["testcaseResults"][:1]} if r["mode"] == "submit" and p.get("testcaseResults") else p)), {"ac_iostream"}, "逐点结果个数"),
            (mut(lambda r, s, p: (s, {**p, "testcaseResults": [{**row, "output": {"excerpt": "4\n", "bytes": 2}} for row in p["testcaseResults"]]} if r["mode"] == "trial" else p)), {"trial_ran"}, "output"),
        ):
            self.assertTrue(all(it.status == "fail" and any(expected in d for d in it.diffs) for it in self.run_with(resp, only=only).values()))
        sub = self.problem.submissions["wa_minus"]
        self.problem.submissions["wa_minus"] = lib.Submission(**{**sub.__dict__, "probe": True})
        self.addCleanup(self.problem.submissions.__setitem__, "wa_minus", sub)
        p_it = self.run_with(lambda _: (200, {"verdict": "AC"}), only={"wa_minus"})["wa_minus"]
        self.assertEqual((p_it.status, p_it.diffs), ("probe", []))


if __name__ == "__main__":
    unittest.main()
