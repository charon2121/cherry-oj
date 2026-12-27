#!/bin/sh
set -eu
umask 077

CHERRY_SERVER_DB_PASSWORD=$(cat /state/db)
CHERRY_SERVER_BINLOG_PASSWORD=$(cat /state/stream)
CHERRY_SERVER_NODE_TOKEN=$(cat /state/node)
CHERRY_SERVER_RABBIT_URI="amqp://cherry:$(cat /state/rabbit)@rabbit:5672"
export CHERRY_SERVER_DB_PASSWORD CHERRY_SERVER_BINLOG_PASSWORD CHERRY_SERVER_NODE_TOKEN CHERRY_SERVER_RABBIT_URI

set -- java -XX:ActiveProcessorCount=2 -Xmx512m -jar /app.jar
if [ ! -f /state/bootstrapped ]; then
    "$@" --cherry.auth.mode=bootstrap --cherry.auth.bootstrap-username=admin \
        --management.endpoint.health.validate-group-membership=false < /state/admin-password
    touch /state/bootstrapped
fi
exec "$@"
