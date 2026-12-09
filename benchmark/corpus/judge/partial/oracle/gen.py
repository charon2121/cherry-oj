#!/usr/bin/env python3
from __future__ import annotations
import sys
from pathlib import Path
for idx, text in enumerate(("1 1\n", "2 3\n", "10 20\n", "1000000 2000000\n", "-5000000 7000000\n", "123456789 987654321\n"), 1):
    (Path(sys.argv[2]) / f"{idx}.in").write_text(text, encoding="utf-8")
