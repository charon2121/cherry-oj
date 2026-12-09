#!/usr/bin/env python3
"""参考解 B：十进制高精度 Decimal 加法，与 A 的二进制整数加法独立。"""
from __future__ import annotations

from decimal import Decimal

a, b = map(Decimal, input().split())
print(a + b)
