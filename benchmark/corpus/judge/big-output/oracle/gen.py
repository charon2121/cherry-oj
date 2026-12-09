#!/usr/bin/env python3
from __future__ import annotations
import sys
from pathlib import Path
for idx, text in enumerate(("100\n", "50000\n"), 1):
    (Path(sys.argv[2]) / f"{idx}.in").write_text(text, encoding="utf-8")
