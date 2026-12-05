#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec .venv/bin/python server.py --listen 127.0.0.1:8080 "$@"
