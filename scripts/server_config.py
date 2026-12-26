#!/usr/bin/env python3
"""核对环境配置的 server 小节，只生成显式指定的非敏感环境变量。"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any


_CONTRACT = Path(__file__).resolve().parents[1] / "contracts/runtime-config.schema.json"
SCHEMA = json.loads(_CONTRACT.read_text(encoding="utf-8"))
_FIELDS = SCHEMA["properties"]["server"]["properties"]
SERVER_KEYS = tuple(_FIELDS)
_TIME_UNITS = {"s": 1, "m": 60, "h": 3600}
_SIZE_UNITS = {"B": 1, "KB": 1024, "MB": 1024**2, "GB": 1024**3}
# 先限制十进制解析量。适用的最大数值为用字节表示的 1 GiB，只有 10 位。
_MAX_DIGITS = 10


def validate_integer(key: str, value: object, spec: dict[str, Any]) -> None:
    low, high = spec["minimum"], spec["maximum"]
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{key} 须为 {low} 到 {high} 之间的整数")


def duration_seconds(value: str) -> int:
    if (not isinstance(value, str) or len(value) > _MAX_DIGITS + 1
            or not re.fullmatch(SCHEMA["$defs"]["duration"]["pattern"], value)):
        raise ValueError("时长须为正整数并带 s、m 或 h 单位")
    return int(value[:-1]) * _TIME_UNITS[value[-1]]


def _size_bytes(key: str, value: object) -> int:
    match = (re.fullmatch(SCHEMA["$defs"]["size"]["pattern"], value)
             if isinstance(value, str) and len(value) <= _MAX_DIGITS + 2 else None)
    if not match:
        raise ValueError(f"server.{key} 须为正整数并带 B、KB、MB 或 GB 单位")
    unit = match.group(1)
    size = int(match.string.removesuffix(unit)) * _SIZE_UNITS[unit]
    maximum = _FIELDS[key]["x-maxBytes"]
    if size > maximum:
        raise ValueError(f"server.{key} 不得超过 {maximum} 字节")
    return size


def validate_server(raw: object) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise ValueError("server 须为 JSON 对象")
    # 未覆盖的容量沿用 application.yaml 的上限，仅参与关联校验，不向进程另写一套默认值。
    sizes = {key: field["x-maxBytes"] for key, field in _FIELDS.items() if "x-maxBytes" in field}
    env: dict[str, str] = {}
    for key, value in raw.items():
        if key not in _FIELDS:
            raise ValueError("server 包含不支持的配置项，请核对允许的字段，凭据须单独注入")
        field = _FIELDS[key]
        if field.get("$ref") == "#/$defs/localPort":
            field = SCHEMA["$defs"]["localPort"]
        if field.get("type") == "integer":
            validate_integer(f"server.{key}", value, field)
        elif field.get("type") == "boolean":
            if type(value) is not bool:
                raise ValueError(f"server.{key} 须为布尔值")
            env[key] = "true" if value else "false"
            continue
        elif "x-maxSeconds" in field:
            try:
                seconds = duration_seconds(value)
            except ValueError as error:
                raise ValueError(f"server.{key} {error}") from None
            if seconds > field["x-maxSeconds"]:
                raise ValueError(f"server.{key} 不得超过 {field['x-maxSeconds']} 秒")
        elif key in sizes:
            sizes[key] = _size_bytes(key, value)
        else:
            raise ValueError(f"server.{key} 缺少校验规则")
        env[key] = str(value)
    if sizes["CHERRY_TEST_DATA_MAX_REQUEST_SIZE"] <= sizes["CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE"]:
        raise ValueError("server.CHERRY_TEST_DATA_MAX_REQUEST_SIZE 须大于 CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE")
    if sizes["CHERRY_TEST_DATA_MAX_ENTRY_SIZE"] > sizes["CHERRY_TEST_DATA_MAX_EXPANDED_SIZE"]:
        raise ValueError("server.CHERRY_TEST_DATA_MAX_ENTRY_SIZE 不得超过 CHERRY_TEST_DATA_MAX_EXPANDED_SIZE")
    return env
