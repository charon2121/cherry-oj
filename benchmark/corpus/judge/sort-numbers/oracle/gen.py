#!/usr/bin/env python3
"""生成 sort-numbers 的 5 个测试点：gen.py <seed> <输出目录>。"""
from __future__ import annotations

import random
import sys
from pathlib import Path

rng, out = random.Random(int(sys.argv[1])), Path(sys.argv[2])
cases = ([42], [5, 3, 5, 1, 3, 9, 1, 5, 2, 9], list(range(1000, 0, -1)),
         [rng.randint(0, 9999) for _ in range(100_000)], [7] * 100_000)
for idx, vals in enumerate(cases, 1):
    (out / f"{idx}.in").write_text(f"{len(vals)}\n{' '.join(map(str, vals))}\n", encoding="utf-8")
