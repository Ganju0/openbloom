#!/usr/bin/env bash
# Compatibility wrapper — see ./start.sh (normal/multi-user mode).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
exec "$ROOT/start.sh" "$@"
