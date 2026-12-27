#!/bin/sh
# 只在首次安装生成密钥。重复执行不能覆盖账号或为已有数据库重建密钥。
set -eu
umask 077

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
    for key in root db stream node rabbit; do
        secret "$key"
    done
    secret admin-password Aa7-
    touch /assets/.initialized /state/initialized
fi

if [ ! -f /assets/.initialized ] || { [ -f /state/bootstrapped ] && [ ! -d /database/mysql ]; }; then
    echo '缺少题目数据或数据库，请恢复配套的数据卷。' >&2
    exit 1
fi
for key in root db stream node rabbit admin-password; do
    test -s "/state/$key" || { echo "请恢复 state 卷中的 $key 文件。" >&2; exit 1; }
done

# 各容器只挂载自己的只读凭据卷。初始化 SQL 仅在 MySQL 首次建库时执行。
install -m 0444 /state/root /mysql-init/root-password
cat > /mysql-init/accounts.sql <<SQL
CREATE DATABASE cherry_server;
CREATE USER 'cherry_server'@'%' IDENTIFIED BY '$(cat /state/db)';
GRANT ALL ON cherry_server.* TO 'cherry_server'@'%';
CREATE USER 'cherry_stream'@'%' IDENTIFIED BY '$(cat /state/stream)';
GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'cherry_stream'@'%';
SQL
chmod 0444 /mysql-init/accounts.sql
install -m 0444 /state/rabbit /queue-auth/password
install -m 0444 /state/node /judge-auth/token
