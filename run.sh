#!/usr/bin/env bash
# Compatibility wrapper — see ./dev.sh (developer mode) and ./start.sh (normal/multi-user mode).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
exec "$ROOT/dev.sh" "$@"
