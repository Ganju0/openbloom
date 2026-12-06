#!/usr/bin/env bash
# Start OpenBloom in developer mode (hot-reload + live React code editing).
# Locked to single-user admin mode by default; use ./start.sh for multi-user hosting.
#
# Environment overrides:
#   PORT               default 3000
#   OPENROOM_DATA_DIR  default ~/.openroom (auto-created per instance)
#   LLAMA_SWAP_URL          default http://127.0.0.1:8888
#   COMFY_URL               default http://127.0.0.1:8188
#   OPENROOM_TERMINAL_ENABLED=1        enable the local terminal (off by default)
#   OPENROOM_TERMINAL_ALLOW_REMOTE=1   allow remote admin terminal (requires IP allowlist)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$ROOT"

if [ -f "$REPO/.env.local" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$REPO/.env.local"
  set +a
fi

export NODE_ENV=development
export PORT="${PORT:-3000}"
export LLAMA_SWAP_URL="${LLAMA_SWAP_URL:-http://127.0.0.1:8888}"
export COMFY_URL="${COMFY_URL:-http://127.0.0.1:8188}"

if [ ! -d "$REPO/node_modules" ]; then
  echo "[dev] installing dependencies (first run)..."
  (cd "$REPO" && pnpm install --frozen-lockfile)
fi

echo "[dev] OpenBloom (single-user dev): http://localhost:${PORT} (data ${OPENROOM_DATA_DIR:-~/.openroom})"
echo "[dev] For normal/multi-user hosting, use ./start.sh"

cd "$REPO"
exec pnpm --filter @openroom/webuiapps dev
