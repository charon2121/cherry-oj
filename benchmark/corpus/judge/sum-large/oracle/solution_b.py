#!/usr/bin/env python3
"""参考解 B：分治求和，与 A 的顺序累加不同。"""
from __future__ import annotations

def total(v: list[int]) -> int:
    return v[0] if len(v) == 1 else total(v[:len(v) // 2]) + total(v[len(v) // 2:])

input()
print(total(list(map(int, input().split()))))
