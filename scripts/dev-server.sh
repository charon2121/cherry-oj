#!/usr/bin/env bash
# 按 ports.env 的端口启动已打包的模块化单体
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
# ports.env 给出缺省值；shell 里已经设置的同名变量优先。
while IFS='=' read -r key value; do
  if [[ $key == CHERRY_*_PORT ]]; then export "$key=${!key:-$value}"; fi
done < "$root/ports.env"
export SERVER_PORT="$CHERRY_SERVER_PORT"
export CHERRY_WEB_ORIGIN="${CHERRY_WEB_ORIGIN:-http://cherry.localhost:$CHERRY_WEB_PORT}"
cd "$root/apps/server"
exec java -jar cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar "$@"
