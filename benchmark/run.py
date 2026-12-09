#!/usr/bin/env python3
"""benchmark 入口脚本：对运行中的 judge 与/或 sandbox 执行器跑语料并输出报告。"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))
import corpus as corpus_lib  # noqa: E402
import judge as judge_lib  # noqa: E402
import report as report_lib  # noqa: E402
import sandbox as sandbox_lib  # noqa: E402

HERE = Path(__file__).resolve().parent
ENTRIES = ("judge", "sandbox")

def git_sha() -> str | None:
    try:
        done = subprocess.run(["git", "rev-parse", "HEAD"], cwd=HERE, capture_output=True, text=True, timeout=10)
        return done.stdout.strip() or None if done.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None

def parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--entries", default="judge", help="入口，逗号分隔：judge、sandbox（默认 judge）")
    p.add_argument("--judge-url", default="http://127.0.0.1:5051", help="judge 的地址")
    p.add_argument("--published-root", type=Path, help="测试数据发布位置（绝对路径）")
    p.add_argument("--corpus", type=Path, default=HERE / "corpus", help="语料根")
    p.add_argument("--executor", type=Path, default=sandbox_lib.DEFAULT_EXECUTOR, help="执行器二进制（sandbox 入口）")
    p.add_argument("--executor-config", type=Path, default=sandbox_lib.DEFAULT_EXECUTOR_CONFIG, help="执行器受信配置")
    p.add_argument("--proc-root", type=Path, default=Path("/proc"), help=argparse.SUPPRESS)
    p.add_argument("--select", help="只运行这些题或攻击样本，逗号分隔；默认全部")
    p.add_argument("--declare", nargs="*", default=[], metavar="KEY=VALUE", help="节点配置声明")
    p.add_argument("--repeat", type=int, default=report_lib.DEFAULT_REPEATS, help="时间、内存类提交重复遍数（默认 %(default)s）")
    p.add_argument("--report", type=Path, help="报告 JSON 路径（默认 benchmark/reports/<时间>.json）")
    return p.parse_args(argv)

def select(corpus: corpus_lib.Corpus, wanted: str | None) -> tuple[list[corpus_lib.Problem], tuple[corpus_lib.AttackSample, ...]]:
    if not wanted:
        return list(corpus.problems.values()), corpus.attack_samples
    names, samples = [n for n in wanted.split(",") if n], {s.name: s for s in corpus.attack_samples}
    if missing := [n for n in names if n not in corpus.problems and n not in samples]:
        raise ValueError(f"没有这些题或攻击样本：{', '.join(missing)}")
    return [corpus.problems[n] for n in names if n in corpus.problems], tuple(samples[n] for n in names if n in samples)

def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        entries = tuple(dict.fromkeys(e for e in args.entries.split(",") if e))
        if not entries or any(e not in ENTRIES for e in entries):
            raise ValueError(f"--entries 只能是 {'、'.join(ENTRIES)}，收到 {args.entries!r}")
        if args.repeat < 1:
            raise ValueError("--repeat 必须是正整数")
        if "judge" in entries and args.published_root is None:
            raise ValueError("judge 入口需要 --published-root")
        declared = report_lib.parse_declared(args.declare, entries)
        corpus = corpus_lib.load_corpus(args.corpus)
        problems, samples = select(corpus, args.select)
        if diffs := corpus_lib.verify_lock(corpus):
            raise corpus_lib.CorpusError("语料与 corpus.lock 不一致：" + "；".join(diffs))
        client = judge_lib.JudgeClient(args.judge_url) if "judge" in entries else None
        version = client.version() if client is not None else None
        executor = inspector = None
        if "sandbox" in entries:
            executor = sandbox_lib.Executor(args.executor, sandbox_lib.load_config(args.executor_config))
            inspector = sandbox_lib.NodeInspector(executor.config, args.proc_root)
        elif samples:
            try:
                inspector = sandbox_lib.NodeInspector(sandbox_lib.load_config(args.executor_config), args.proc_root)
            except sandbox_lib.ExecutorError:
                inspector = None
    except (ValueError, corpus_lib.CorpusError, judge_lib.ClientError, sandbox_lib.ExecutorError) as error:
        print(f"环境或配置错误：{error}", file=sys.stderr)
        return report_lib.EXIT_ENVIRONMENT

    started = report_lib.now()
    run_id = started.replace("-", "").replace(":", "").lower()
    results: list[report_lib.ProblemResult] = []
    attack: list[report_lib.AttackResult] = []
    try:
        if client is not None:
            runner = judge_lib.JudgeRunner(client, args.published_root.resolve(), declared, args.repeat, run_id)
            results += [runner.run_problem(p) for p in problems]
            if corpus.attack_common is not None:
                attack += runner.run_attacks(corpus.attack_common, samples, inspector)
        if executor is not None:
            assert inspector is not None
            probe_src = corpus.attack_common.probe_source if corpus.attack_common else None
            more, more_atk = sandbox_lib.SandboxRunner(executor, inspector, declared, probe_src, args.repeat).run(corpus, problems, bool(samples))
            results += more
            attack += [a for a in more_atk if a.name in {s.name for s in samples}]
    except (judge_lib.PublishError, sandbox_lib.ExecutorError, OSError) as error:
        print(f"环境或配置错误：{error}", file=sys.stderr)
        return report_lib.EXIT_ENVIRONMENT

    results, attack = report_lib.merge(results), report_lib.merge(attack)
    endpoint = client.url if client is not None else "（未使用 judge 入口）"
    rep = report_lib.build_report(started, report_lib.now(),
                                  report_lib.environment(endpoint, version.get("version") if version else None, declared, git_sha(),
                                                         corpus_lib.corpus_digest(corpus.digests())), results, len(samples), attack)
    dest = args.report or HERE / "reports" / f"{started.replace(':', '')}-{urlsplit(client.url).hostname if client else 'node'}.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(rep, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(report_lib.render_text(rep))
    print(f"\n报告：{dest}")
    return report_lib.exit_code(results, attack)

if __name__ == "__main__":
    sys.exit(main())
