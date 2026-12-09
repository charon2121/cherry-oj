#!/usr/bin/env python3
"""参考解 B：基于 heapq 的堆排序，与 A 的内置 Timsort 不同。"""
from __future__ import annotations
import heapq

input()
values = list(map(int, input().split()))
heapq.heapify(values)
print(" ".join(str(heapq.heappop(values)) for _ in range(len(values))))
