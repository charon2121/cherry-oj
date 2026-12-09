#!/usr/bin/env python3
"""不需要 judge 的语料检查：校验格式、corpus.lock 以及重新生成的数据一致性。"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import corpus as corpus_lib  # noqa: E402
import generate  # noqa: E402

def check(root: Path, regenerate: bool = True) -> list[str]:
    try:
        corpus = corpus_lib.load_corpus(root)
    except corpus_lib.CorpusError as err:
        return [str(err)]
    problems = corpus_lib.verify_lock(corpus)
    if regenerate:
        for name, prob in corpus.problems.items():
            try:
                with generate.regenerate(prob.directory, prob.seed) as scratch:
                    if generate.tree_bytes(scratch) != generate.tree_bytes(prob.testdata):
                        problems.append(f"{name}：重新生成的数据与入库的不一致（数据漂移）")
            except generate.GenerateError as err:
                problems.append(f"{name}：重新生成失败：{err}")
    return problems

def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--corpus", type=Path, default=generate.DEFAULT_CORPUS)
    p.add_argument("--no-regenerate", action="store_true")
    args = p.parse_args(argv)
    if problems := check(args.corpus, not args.no_regenerate):
        for line in problems:
            print(f"✗ {line}", file=sys.stderr)
        return 1
    print("✓ 语料合格，与 corpus.lock 一致" + ("" if args.no_regenerate else "，重新生成的数据逐字节相同"))
    return 0

if __name__ == "__main__":
    sys.exit(main())
