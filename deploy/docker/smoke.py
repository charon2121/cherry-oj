#!/usr/bin/env python3
"""用临时安装的初始管理员登录，验证题库、助手配置和判题节点注册。"""

from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from typing import Any


def main() -> int:
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor())
    headers = {"Host": "cherry-oj.localhost:17050", "Origin": "http://cherry-oj.localhost:17050"}

    def request(path: str, data: dict[str, str] | None = None) -> dict[str, Any]:
        body = json.dumps(data).encode() if data else None
        req = urllib.request.Request("http://127.0.0.1:17050/api/" + path, body, headers)
        with client.open(req, timeout=15) as response:
            return json.load(response)["data"]

    if not isinstance(request("problems")["items"], list):
        raise RuntimeError("题库没有返回列表")
    headers["X-CSRF-Token"] = request("auth/csrf")["token"]
    headers["Content-Type"] = "application/json"
    password = subprocess.check_output(["docker", "compose", "exec", "-T", "server",
                                        "cat", "/state/admin-password"], text=True, timeout=15)
    user = request("auth/login", {"username": "admin", "password": password.strip()})["user"]
    if user["role"] != "ADMIN":
        raise RuntimeError("初始化的管理员角色不正确")
    headers["X-Expected-User-Id"] = user["id"]
    if not request("admin/agent/config")["tasksEnabled"]:
        raise RuntimeError("助手任务未启用")

    sql = "SELECT COUNT(*) FROM cherry_server.judge_node WHERE lease_expires_at>UTC_TIMESTAMP(6)"
    for _ in range(30):
        count = subprocess.check_output([
            "docker", "compose", "exec", "-T", "mysql", "sh", "-ec",
            'MYSQL_PWD=$(cat "$MYSQL_ROOT_PASSWORD_FILE") mysql -uroot -BN -e "$1"', "check", sql,
        ], text=True, timeout=15)
        if count.strip() == "1":
            print("✓ 题库、初始登录、助手配置和判题节点注册正常")
            return 0
        time.sleep(1)
    raise RuntimeError("判题节点未注册")


if __name__ == "__main__":
    sys.exit(main())
