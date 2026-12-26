#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH:$HOME/.docker/bin:/Applications/Docker.app/Contents/Resources/bin"
if [ "$(uname -s)" = Darwin ] && [ -t 1 ]; then
    set -- --open "$@"
fi
exec python3 scripts/dev.py up "$@"
