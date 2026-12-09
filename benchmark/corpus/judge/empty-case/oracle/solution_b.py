#!/usr/bin/env python3
"""参考解 B：逐行累加，与 A 的一次读完不同。"""
from __future__ import annotations
import sys

count = total = 0
for line in sys.stdin:
    for tok in line.split():
        total, count = total + int(tok), count + 1
if count:
    sys.stdout.write(f"{total}\n")
