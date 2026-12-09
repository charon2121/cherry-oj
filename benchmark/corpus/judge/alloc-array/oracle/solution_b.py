#!/usr/bin/env python3
"""参考解 B：二进制还原，与 A 的直接输出不同。"""
from __future__ import annotations

print(int(bin(int(input()))[2:], 2))
