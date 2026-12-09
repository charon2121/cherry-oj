#!/usr/bin/env python3
"""参考解 B：位运算加法，与 A 的算术加法不同。"""
from __future__ import annotations

MASK = (1 << 64) - 1
x, y = (v & MASK for v in map(int, input().split()))
while y:
    x, y = (x ^ y) & MASK, ((x & y) << 1) & MASK
print(x - (1 << 64) if x >> 63 else x)
