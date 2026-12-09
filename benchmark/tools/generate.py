#!/usr/bin/env python3
"""确定性地生成题目测试数据，并用两份独立参考解交叉验证期望输出（协议 §2.3、§2.4）。"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

sys.path.insert(0, str(Path(__file__).resolve().parent))
import corpus as corpus_lib  # noqa: E402

DEFAULT_CORPUS = Path(__file__).resolve().parents[1] / "corpus"
TIMEOUT_SECONDS = 60

class GenerateError(Exception):
    pass

def run(command: list[str], stdin: bytes = b"") -> bytes:
    try:
        done = subprocess.run(command, input=stdin, capture_output=True, timeout=TIMEOUT_SECONDS, check=False)
    except subprocess.TimeoutExpired as err:
        raise GenerateError(f"{' '.join(command)} 超过 {TIMEOUT_SECONDS} 秒") from err
    if done.returncode != 0:
        raise GenerateError(f"{' '.join(command)} 退出码 {done.returncode}：{done.stderr.decode(errors='replace')[:500]}")
    return done.stdout

def build_testdata(problem_dir: Path, seed: int, destination: Path) -> None:
    oracle = problem_dir / "oracle"
    for script in ("gen.py", "solution_a.py", "solution_b.py"):
        if not (oracle / script).is_file():
            raise GenerateError(f"{problem_dir.name}：缺少 oracle/{script}")
    run([sys.executable, str(oracle / "gen.py"), str(seed), str(destination)])
    if not (inputs := sorted(destination.glob("*.in"))):
        raise GenerateError(f"{problem_dir.name}：gen.py 没有写出任何 .in")
    for path in inputs:
        data = path.read_bytes()
        ans_a, ans_b = run([sys.executable, str(oracle / "solution_a.py")], data), run([sys.executable, str(oracle / "solution_b.py")], data)
        if ans_a != ans_b:
            raise GenerateError(f"{problem_dir.name}/{path.name}：两份参考解的输出不一致，这道题不合格")
        path.with_suffix(".out").write_bytes(ans_a)
    (destination / "testdata.json").write_text(json.dumps(corpus_lib.testdata_pack.build(destination), indent=2) + "\n", encoding="utf-8")

@contextmanager
def regenerate(problem_dir: Path, seed: int) -> Iterator[Path]:
    with tempfile.TemporaryDirectory(prefix="benchmark-generate-") as scratch:
        (dest := Path(scratch) / "testdata").mkdir()
        build_testdata(problem_dir, seed, dest)
        yield dest

def tree_bytes(directory: Path) -> dict[str, bytes]:
    return {p.name: p.read_bytes() for p in sorted(directory.iterdir()) if p.is_file()}

def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--corpus", type=Path, default=DEFAULT_CORPUS, help="语料根（默认 benchmark/corpus）")
    p.add_argument("--problem", action="append", help="只生成这道题，可重复；默认全部")
    p.add_argument("--update-lock", action="store_true", help="用新数据更新 corpus.lock（必须同时给 --reason）")
    p.add_argument("--reason", help="更新锁定文件的原因")
    args = p.parse_args(argv)
    if args.update_lock and not args.reason:
        p.error("--update-lock 必须同时给 --reason，说明为什么数据变了")
    root = args.corpus.resolve()
    names = sorted(args.problem or [d.name for d in (root / "judge").iterdir() if d.is_dir()])
    try:
        for name in names:
            if not (pdir := root / "judge" / name).is_dir():
                raise GenerateError(f"没有题目 {name}")
            meta = corpus_lib.read_json(pdir / "problem.json")
            if not isinstance(meta, dict) or isinstance(meta.get("seed"), bool) or not isinstance(meta.get("seed"), int):
                raise GenerateError(f"{pdir / 'problem.json'} 的 seed 必须是整数")
            with regenerate(pdir, meta["seed"]) as scratch:
                if (target := pdir / "testdata").is_dir():
                    shutil.rmtree(target)
                shutil.copytree(scratch, target)
            print(f"✓ {name}：写入 {target}")
        corpus = corpus_lib.load_corpus(root, require_lock=not args.update_lock)
        if args.update_lock:
            (root / "corpus.lock").write_text(json.dumps(corpus_lib.lock_document(corpus.digests()), indent=2) + "\n", encoding="utf-8")
            print(f"✓ 更新 corpus.lock，原因：{args.reason}")
        elif diffs := corpus_lib.verify_lock(corpus):
            print(f"✗ 数据与锁定文件不一致：{diffs[0]}", file=sys.stderr)
            return 1
    except (GenerateError, corpus_lib.CorpusError) as err:
        print(f"错误：{err}", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
