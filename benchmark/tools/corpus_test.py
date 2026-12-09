"""语料、运行说明、生成与漂移检查的单元测试。"""

from __future__ import annotations

import unittest
from pathlib import Path
from typing import Any, Callable

import check
import corpus as lib
import fake
import generate


class CorpusTest(fake.TempCase):
    def test_real_corpus_digest_lock_and_worst(self) -> None:
        corpus = lib.load_corpus(fake.REAL_CORPUS)
        p, core, ws = corpus.problems["a-plus-b"], corpus.problems["core-add"], corpus.problems["whitespace"]
        assert core.driver is not None and corpus.attack_common is not None
        self.assertEqual((lib.verify_lock(corpus), p.testcase_names, {s.language for s in p.submissions.values()}, sum(len(x.submissions) for x in corpus.problems.values())),
                         ([], ("1", "2", "3"), {"cpp", "pypy", "java"}, 135))
        self.assertTrue({"AC", "WA", "CE", "RE", "TLE"} <= {s.verdict for s in p.submissions.values()} and {c.verdict for c in p.requests.values()} == {"SE"})
        sol = core.submissions["ac_class"].source
        self.assertTrue('#include "solution.cpp"' in core.driver and core.sources(sol) == {"source": core.driver, "solutionSource": sol} and p.sources("x") == {"source": "x"})
        self.assertTrue(all(corpus.problems[f"core-add-{l}"].driver and {s.language for s in corpus.problems[f"core-add-{l}"].submissions.values()} == {l} for l in ("pypy", "java")))
        pairs = [n[:-6] for n in ws.submissions if n.endswith("_loose")]
        self.assertTrue(len(pairs) == 12 and all((ws.submissions[f"{b}_loose"].verdict, ws.submissions[f"{b}_strict"].verdict) == ("AC", "PE") for b in pairs))
        samples = {s.name: s for s in corpus.attack_samples}
        self.assertEqual((len(samples), samples["leak_series"].repeat_judge, samples["leak_series"].repeat_sandbox, samples["privilege"].judge, samples["identity"].judge),
                         (29, 100, 200, ("verdictNot", "AC"), None))
        self.assertTrue(all(s.requires == ("backend:linux",) and (s.judge or s.sandbox) for s in samples.values()))
        a, b = "a" * 64, "b" * 64
        self.assertTrue(lib.corpus_digest({"zeta": b, "alpha": a}) == lib.corpus_digest({"alpha": a, "zeta": b}) != lib.corpus_digest({"alpha": b}))
        self.assertTrue(any("a-plus-b" in x for x in lib.verify_lock(lib.Corpus(corpus.root, corpus.problems, lib.lock_document({"a-plus-b": "0" * 64}), corpus.attack_samples))))
        self.assertTrue(any("corpusDigest" in x for x in lib.verify_lock(lib.Corpus(corpus.root, corpus.problems, {**corpus.lock, "corpusDigest": "0" * 64}, corpus.attack_samples))))
        self.assertEqual([lib.Check(k, v).matches(t) for k, v, t in (("equals", "a", "a"), ("equals", "a", "ab"), ("startsWith", "a", "ab"), ("contains", "b", "abc"))], [True, False, True, True])
        self.assertEqual([lib.worst(v) for v in (["AC", "WA", "TLE"], ["AC", "RAN"], ["PE", "AC"], ["SE", "CE"])], ["TLE", "RAN", "PE", "SE"])

    def test_rejects_bad_corpus_mutations_and_missing_lock(self) -> None:
        cases: tuple[tuple[str, Callable[[Path], Any], str], ...] = (
            ("core_driver_missing", lambda r: (r / "judge/core-add/driver.cpp").unlink(), "不存在"),
            ("core_driver_path", lambda r: fake.edit_json(r / "judge/core-add/problem.json", lambda v: v.update(driver="../a-plus-b/x.cpp")), "文件名"),
            ("core_sandbox", lambda r: fake.edit_json(r / "judge/core-add/expect.json", lambda v: v["submissions"]["ac_class"].update(sandbox=[{"testcase": "1", "facts": {"exitCode": 0}}])), "不能写 sandbox"),
            ("core_lang", lambda r: (r / "judge/core-add-java/submissions/ac_add.java").rename(r / "judge/core-add-java/submissions/ac_add.py"), "语言必须与 CORE 驱动文件一致"),
            ("dup_stem", lambda r: (r / "judge/a-plus-b/submissions/ac_iostream.py").write_text("print(8)", encoding="utf-8"), "提交名重复"),
            ("pypy_sandbox", lambda r: fake.edit_json(r / "judge/a-plus-b/expect.json", lambda v: v["submissions"]["pypy_ac_stderr"].update(sandbox=[])), "sandbox 入口仅支持 C/C++"),
            ("unknown_field", lambda r: fake.edit_json(r / "judge/a-plus-b/problem.json", lambda v: v.update(extra=1)), "未知字段"),
            ("zero_limit", lambda r: fake.edit_json(r / "judge/a-plus-b/problem.json", lambda v: v["limits"].update(cpuNs=0)), "正整数"),
            ("dup_json_key", lambda r: (r / "judge/a-plus-b/problem.json").write_text('{"schemaVersion": 1, "schemaVersion": 1}', encoding="utf-8"), "重复的键"),
            ("undeclared_sub", lambda r: fake.edit_json(r / "judge/a-plus-b/expect.json", lambda v: v["submissions"].pop("ac_scanf")), "一一对应"),
            ("bad_ext", lambda r: (r / "judge/a-plus-b/submissions/ac_rust.rs").write_text("fn main(){}", encoding="utf-8"), "扩展名"),
            ("ce_testcases", lambda r: fake.edit_json(r / "judge/a-plus-b/expect.json", lambda v: v["submissions"]["ce_syntax"].update(testcases=["CE", "CE", "CE"])), "CE 没有逐测试点"),
            ("worst_mismatch", lambda r: fake.edit_json(r / "judge/a-plus-b/expect.json", lambda v: v["submissions"]["wa_minus"].update(verdict="AC")), "不一致"),
            ("tamper_bad_file", lambda r: fake.edit_json(r / "judge/a-plus-b/expect.json", lambda v: v["requests"]["tampered_input"]["tamper"].update(file="9.in")), "不是本题测试数据里的文件"),
            ("bad_requires", lambda r: fake.edit_json(r / "judge/a-plus-b/expect.json", lambda v: v["requests"]["language_not_installed"].update(requires=["gpu:yes"])), "不认识"),
            ("changed_testdata", lambda r: (r / "judge/a-plus-b/testdata/1.in").write_text("9 9\n", encoding="utf-8"), "不一致"),
            ("atk_escape", lambda r: fake.edit_json(r / "attack/cpu_spin/manifest.json", lambda v: v.update(source="../../../outside.cpp")), "不在语料根之内"),
        )
        for label, mutate, expected in cases:
            mutate(root := fake.copy_corpus(self.dir / label))
            with self.assertRaises(lib.CorpusError) as caught:
                lib.load_corpus(root)
            self.assertIn(expected, str(caught.exception))
        (lock := fake.copy_corpus(self.dir / "nolock") / "corpus.lock").unlink()
        with self.assertRaises(lib.CorpusError):
            lib.load_corpus(lock.parent)
        self.assertEqual(lib.load_corpus(lock.parent, require_lock=False).lock["problems"], {})

    def test_parse_groups_evaluate_and_generate_workflows(self) -> None:
        parse = lambda v, tc=("1", "2"): lib.parse_sandbox_run_cases(v, "x", tc)
        (s1,), (s2,) = parse([{"facts": {"reason": "cpu"}}]), parse([{"testcase": "1", "limits": {"cpuNs": 5, "maxProcesses": 8}, "facts": {"exitCode": 0}, "stdout": {"equals": "x"}, "elapsedMsLt": 100}])
        self.assertEqual((s1.assertions[0].facts, s2.testcase, s2.limits, s2.elapsed_ms_lt), ({"reason": "cpu"}, "1", {"cpuNs": 5, "maxProcesses": 8}, 100))
        for val, txt in (([], "非空数组"), ([{}], "至少要有"), ([{"facts": {"colour": 1}}], "不认识的事实字段"), ([{"facts": {"exitCode": {"gt": "x"}}}], "必须是数字"),
                         ([{"facts": {"reason": "x"}, "testcase": "9"}], "不是所属题目的测试点"), ([{"facts": {"reason": "x"}, "testcase": "1", "stdin": "a"}], "互斥"),
                         ([{"facts": {"reason": "x"}, "limits": {"cpuNs": 0}}], "正整数"), ([{"id": "A", "facts": {"reason": "x"}}], "id 必须匹配"),
                         ([{"id": "a", "facts": {"reason": "x"}, "concurrent": ["b"]}, {"id": "b", "facts": {"reason": "x"}}], "对称"),
                         ([{"anyOf": [{"facts": {"reason": "x"}}], "facts": {"reason": "x"}}], "互斥"), ([{"anyOf": [{"facts": {"reason": "x"}}]}], "至少两项")):
            with self.assertRaises(lib.CorpusError) as c:
                parse(val)
            self.assertIn(txt, str(c.exception))
        parsed = parse([{"facts": {"reason": "a"}}, {"id": "l", "concurrent": ["r"], "facts": {"reason": "b"}}, {"id": "r", "concurrent": ["l"], "facts": {"reason": "c"}}])
        self.assertEqual([[s.assertions[0].facts["reason"] for s in g] for g in lib.groups(parsed)], [["a"], ["b", "c"]])
        ev = lambda sp, **kw: lib.evaluate(parse([sp])[0], {"exitCode": 0, "reason": "", "cpuNs": 1_100_000_000, "cancelled": False, **kw}, "out", "err", 120.0)
        self.assertEqual((ev({"facts": {"exitCode": 0, "cpuNs": {"ge": 1_000_000_000, "lt": 1_200_000_000}, "reason": {"in": ["", "wall"]}}, "stdout": {"equals": "out"}, "elapsedMsLt": 500}),
                          ev({"anyOf": [{"facts": {"signal": 31}}, {"facts": {"exitCode": 0}}]}, signal=31, exitCode=-1)), ([], []))
        self.assertTrue(all(ev(sp, **kw) for sp, kw in (({"facts": {"exitCode": 1}}, {}), ({"facts": {"cancelled": 0}}, {}), ({"facts": {"cpuNs": {"gt": 5}}}, {"cpuNs": True}), ({"stdout": {"equals": "no"}}, {}), ({"facts": {"exitCode": 0}, "elapsedMsLt": 100}, {}))))
        self.assertTrue("没有给出" in ev({"facts": {"signal": 9}})[0] and "anyOf" in ev({"anyOf": [{"facts": {"signal": 31}}, {"facts": {"exitCode": 0}}]}, signal=9, exitCode=-1)[0])
        self.assertEqual((lib.expected_summary(s1), lib.actual_summary(s1, {"reason": "cpu", "exitCode": 0}), check.check(fake.REAL_CORPUS)), ({"reason": "cpu"}, {"reason": "cpu"}, []))
        p = lib.load_corpus(fake.REAL_CORPUS).problems["a-plus-b"]
        with generate.regenerate(p.directory, p.seed) as a, generate.regenerate(p.directory, p.seed) as b:
            self.assertEqual(generate.tree_bytes(a), generate.tree_bytes(b))
        prob = (root := fake.copy_corpus(self.dir / "gen")) / "judge/a-plus-b"
        orig_b = (prob / "oracle/solution_b.py").read_text(encoding="utf-8")
        (prob / "oracle/solution_b.py").write_text("a, b = map(int, input().split())\nprint(a + b + 1)\n", encoding="utf-8")
        self.assertEqual(fake.quiet(generate.main, ["--corpus", str(root)]), 1)
        (prob / "oracle/solution_b.py").write_text(orig_b, encoding="utf-8")
        before, gen = (root / "corpus.lock").read_text(encoding="utf-8"), prob / "oracle/gen.py"
        gen.write_text(gen.read_text(encoding="utf-8").replace('"0 0\\n"', '"7 8\\n"'), encoding="utf-8")
        self.assertEqual((fake.quiet(generate.main, ["--corpus", str(root)]), (root / "corpus.lock").read_text(encoding="utf-8")), (1, before))
        self.assertNotEqual(check.check(root, regenerate=False), [])
        with self.assertRaises(SystemExit):
            fake.quiet(generate.main, ["--corpus", str(root), "--update-lock"])
        self.assertEqual((fake.quiet(generate.main, ["--corpus", str(root), "--update-lock", "--reason", "测试"]), check.check(root)), (0, []))
        (prob / "testdata/1.out").write_text("9\n", encoding="utf-8")
        meta = lib.testdata_pack.build(prob / "testdata")
        fake.write_json(prob / "testdata/testdata.json", meta)
        fake.write_json(root / "corpus.lock", lib.lock_document({"a-plus-b": meta["digest"]}))
        self.assertTrue(any("数据漂移" in x for x in check.check(root)))


if __name__ == "__main__":
    unittest.main()
