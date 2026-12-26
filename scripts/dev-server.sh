#!/usr/bin/env bash
# 分开启动时也使用项目的环境配置。
set -euo pipefail
exec python3 "$(dirname "$0")/dev_services.py" server "$@"
