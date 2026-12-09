#!/usr/bin/env python3
from __future__ import annotations
import sys
from pathlib import Path
for idx, text in enumerate(("3\n1 2 3\n", "3\n2000000000 2000000000 2000000000\n", "2\n4611686018427387903 4611686018427387903\n", "4\n-5 3 -100 20\n"), 1):
    (Path(sys.argv[2]) / f"{idx}.in").write_text(text, encoding="utf-8")
