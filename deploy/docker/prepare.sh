#!/bin/sh
# 只在首次安装生成密钥。重复执行不能覆盖账号或为已有数据库重建密钥。
set -eu
umask 077

# 直接用 Compose 时也先核对关联端口，再初始化数据卷。
check_port() {
    case "$2" in
        ''|0*|*[!0-9]*) ;;
        *) if [ "${#2}" -le 5 ] && [ "$2" -ge 1024 ] && [ "$2" -le 65535 ]; then return; fi ;;
    esac
    echo "$1 须为 1024 至 65535 的端口。" >&2
    exit 1
}
check_port DEV_PORT "$DEV_PORT"
check_port JUDGE_PORT "$JUDGE_PORT"
if [ "$JUDGE_PORT" = 8080 ] || [ "$JUDGE_PORT" = "$DEV_PORT" ]; then
    echo 'JUDGE_PORT 不能与 Web 端口或容器内的 Java 端口 8080 相同。' >&2
    exit 1
fi
if ! printf '%s\n' "$DEV_ORIGIN" | grep -Eq "^http://[a-z0-9.-]+[.]localhost:$DEV_PORT$"; then
    echo 'DEV_ORIGIN 须为 .localhost 本机站点且端口与 DEV_PORT 一致。' >&2
    exit 1
fi

secret() {
    value=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
    [ "${#value}" = 48 ] || exit 1
    printf '%s%s\n' "${2:-}" "$value" > "/state/$1"
    chown 10001:10001 "/state/$1"
}

if [ ! -f /state/initialized ]; then
    if [ -d /database/mysql ] || [ -f /state/bootstrapped ]; then
        echo '检测到已有数据库，请恢复配套的 state 数据卷。' >&2
        exit 1
    fi
    chown 10001:10001 /state /assets
    chmod 700 /state
    chmod 755 /assets
    for key in root db node rabbit; do
        secret "$key"
    done
    secret admin-password Aa7-
    touch /assets/.initialized /state/initialized
fi

if [ ! -f /assets/.initialized ] || { [ -f /state/bootstrapped ] && [ ! -d /database/mysql ]; }; then
    echo '缺少题目数据或数据库，请恢复配套的数据卷。' >&2
    exit 1
fi
for key in root db node rabbit admin-password; do
    test -s "/state/$key" || { echo "请恢复 state 卷中的 $key 文件。" >&2; exit 1; }
done

# 各容器只挂载自己的只读凭据卷。初始化 SQL 仅在 MySQL 首次建库时执行。
install -m 0444 /state/root /mysql-init/root-password
cat > /mysql-init/accounts.sql <<SQL
CREATE DATABASE cherry_server;
CREATE USER 'cherry_server'@'%' IDENTIFIED BY '$(cat /state/db)';
GRANT ALL ON cherry_server.* TO 'cherry_server'@'%';
SQL
chmod 0444 /mysql-init/accounts.sql
install -m 0444 /state/rabbit /queue-auth/password
install -m 0444 /state/node /judge-auth/token
