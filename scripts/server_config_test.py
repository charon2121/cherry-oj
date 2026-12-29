#!/usr/bin/env python3
"""验证服务端环境设置的类型、预算上限、关联校验与凭据边界。"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from server_config import SERVER_KEYS, duration_seconds, validate_server


class ServerConfigTest(unittest.TestCase):
    def test_only_explicit_values_reach_process_environment(self) -> None:
        self.assertEqual(validate_server({}), {})
        for enabled, expected in ((True, "true"), (False, "false")):
            self.assertEqual(validate_server({
                "CHERRY_CUSTOM_RUN_ENABLED": enabled,
                "CHERRY_CUSTOM_RUN_MAX_CONCURRENCY": 2,
                "CHERRY_JUDGE_TIMEOUT": "5m",
            }), {
                "CHERRY_CUSTOM_RUN_ENABLED": expected,
                "CHERRY_CUSTOM_RUN_MAX_CONCURRENCY": "2",
                "CHERRY_JUDGE_TIMEOUT": "5m",
            })

    def test_invalid_types_and_secrets_never_appear_in_errors(self) -> None:
        for raw in (None, [], "", 1, False):
            with self.assertRaises(ValueError):
                validate_server(raw)
        for key in SERVER_KEYS:
            for value in (None, "", "sensitive-value", [], {}):
                with self.subTest(key=key):
                    with self.assertRaisesRegex(ValueError, key) as error:
                        validate_server({key: value})
                    self.assertNotIn("sensitive-value", str(error.exception))
        for key in ("CHERRY_SERVER_DB_PASSWORD", "CHERRY_SERVER_NODE_TOKEN", "CHERRY_AGENT_KEY_FILE",
                    "CHERRY_SERVER_AUTHORING_OPENAI_API_KEY", "CHERRY_SERVER_FILES_ROOT",
                    "CHERRY_SERVER_TEST_DATA_ROOT", "CHERRY_AGENT_SANDBOX_ENABLED", "SERVER_ADDRESS",
                    "CHERRY_UNKNOWN"):
            with self.subTest(key=key):
                with self.assertRaises(ValueError) as error:
                    validate_server({key: True if key == "CHERRY_AGENT_SANDBOX_ENABLED" else "sensitive-value"})
                self.assertNotIn("sensitive-value", str(error.exception))
        for value in ("true", "false", 1, 0):
            with self.assertRaises(ValueError):
                validate_server({"CHERRY_CUSTOM_RUN_ENABLED": value})

    def test_integer_ranges_match_host_and_spring_constraints(self) -> None:
        for key, low, high in (
            ("DEV_PORT", 1024, 65535),
            ("CHERRY_SERVER_PORT", 1024, 65535),
            ("CHERRY_FORMAL_PARALLELISM", 1, 32),
            ("CHERRY_AUTHORING_PARALLELISM", 1, 32),
            ("CHERRY_AGENT_PARALLELISM", 1, 32),
            ("CHERRY_AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS", 86_400, 7_776_000),
            ("CHERRY_CUSTOM_RUN_MAX_CONCURRENCY", 1, 64),
            ("CHERRY_GATEWAY_LOGIN_IP_RATE_LIMIT_PER_MINUTE", 10, 2_147_483_647),
            ("CHERRY_TEST_DATA_MAX_FILES", 2, 2000),
            ("CHERRY_TEST_DATA_MAX_COMPRESSION_RATIO", 2, 100),
        ):
            for value in (low, high):
                self.assertEqual(validate_server({key: value}), {key: str(value)})
            for invalid in (low - 1, high + 1, True, float(low), str(low)):
                with self.subTest(key=key, value=invalid), self.assertRaisesRegex(ValueError, key):
                    validate_server({key: invalid})

    def test_duration_limits_apply_after_conversion_to_seconds(self) -> None:
        self.assertEqual(duration_seconds("1h"), 3600)
        for key, minutes in (("CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET", 3),
                             ("CHERRY_JUDGE_NODE_LEASE_DURATION", 5),
                             ("CHERRY_JUDGE_TIMEOUT", 10)):
            for value in ("1s", f"{minutes}m", f"{minutes * 60}s"):
                self.assertEqual(validate_server({key: value}), {key: value})
            for invalid in (1, True, "0s", "-1s", "01s", "1", "1.5s", "1s\n", "1ms", "1h",
                            f"{minutes * 60 + 1}s", "9" * 5000 + "s"):
                with self.subTest(key=key), self.assertRaisesRegex(ValueError, key):
                    validate_server({key: invalid})

    def test_size_caps_match_spring_defaults(self) -> None:
        yaml = (Path(__file__).resolve().parents[1] /
                "apps/server/cherry-server/src/main/resources/application.yaml").read_text(encoding="utf-8")
        for key, limit, mib in (
            ("CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE", "100MB", 100),
            ("CHERRY_TEST_DATA_MAX_REQUEST_SIZE", "101MB", 101),
            ("CHERRY_TEST_DATA_MAX_EXPANDED_SIZE", "1GB", 1024),
            ("CHERRY_TEST_DATA_MAX_ENTRY_SIZE", "64MB", 64),
            ("CHERRY_PROBLEM_PACKAGE_MAX_SIZE", "128MB", 128),
        ):
            self.assertEqual(set(re.findall(r"\$\{" + key + r":([^}]+)\}", yaml)), {limit})
            for value in (limit, f"{mib * 1024**2}B"):
                self.assertEqual(validate_server({key: value}), {key: value})
            for invalid in (1, True, "0B", "-1B", "1", "1mb", "1.5MB", "1MiB",
                            f"{mib * 1024**2 + 1}B", "9" * 5000 + "B"):
                with self.subTest(key=key), self.assertRaisesRegex(ValueError, key):
                    validate_server({key: invalid})

    def test_related_sizes_use_explicit_values_or_effective_spring_defaults(self) -> None:
        archive = "CHERRY_TEST_DATA_MAX_ARCHIVE_SIZE"
        request = "CHERRY_TEST_DATA_MAX_REQUEST_SIZE"
        expanded = "CHERRY_TEST_DATA_MAX_EXPANDED_SIZE"
        entry = "CHERRY_TEST_DATA_MAX_ENTRY_SIZE"
        valid = {archive: "1MB", request: "1025KB", entry: "1024KB", expanded: "1MB"}
        self.assertEqual(validate_server(valid), valid)
        for raw in ({request: "100MB"}, {archive: "1MB", request: "1024KB"},
                    {expanded: "63MB"}, {expanded: "1MB", entry: "1025KB"}):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                validate_server(raw)


if __name__ == "__main__":
    unittest.main()
