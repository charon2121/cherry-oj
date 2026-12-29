#!/bin/sh
set -eu
umask 077

CHERRY_SERVER_DB_PASSWORD=$(cat /state/db)
CHERRY_SERVER_NODE_TOKEN=$(cat /state/node)
CHERRY_SERVER_RABBIT_URI="amqp://cherry:$(cat /state/rabbit)@rabbit:5672"
export CHERRY_SERVER_DB_PASSWORD CHERRY_SERVER_NODE_TOKEN CHERRY_SERVER_RABBIT_URI

if ! printf '%s\n' "$JVM_PROCESSORS" | grep -Eq '^[1-9][0-9]{0,2}$' || [ "$JVM_PROCESSORS" -gt 256 ]; then
    echo 'JVM_PROCESSORS 须为 1 至 256 的整数' >&2
    exit 1
fi
if ! printf '%s\n' "$JVM_MAX_HEAP" | grep -Eq '^[1-9][0-9]{0,8}[mg]$'; then
    echo 'JVM_MAX_HEAP 须为正整数加 m 或 g' >&2
    exit 1
fi
set -- java "-XX:ActiveProcessorCount=$JVM_PROCESSORS" "-Xmx$JVM_MAX_HEAP" -jar /app.jar
if [ ! -f /state/bootstrapped ]; then
    "$@" --cherry.auth.mode=bootstrap --cherry.auth.bootstrap-username=admin \
        --management.endpoint.health.validate-group-membership=false < /state/admin-password
    touch /state/bootstrapped
fi
exec "$@"
