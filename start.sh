#!/usr/bin/env bash
# Start OpenBloom (normal / multi-user mode).
# Builds the compiled frontend (skip with --no-build) and serves dist + all /api routes.
# Use this for daily phone/desktop use and for sharing with guest accounts (behind Tailscale/HTTPS).
#
# Environment overrides:
#   PORT               default 3000
#   OPENROOM_DATA_DIR  default ~/.openroom (auto-created per instance)
#   LLAMA_SWAP_URL          default http://127.0.0.1:8888
#   COMFY_URL               default http://127.0.0.1:8188
#   OPENROOM_GUEST_QUOTA_MB default 500 (0 = unlimited; admin is always unlimited)
#   OPENROOM_TERMINAL_ENABLED=1        enable the local terminal (admin-only, off by default)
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

SKIP_BUILD=0
for arg in "$@"; do
  if [ "$arg" = "--no-build" ]; then
    SKIP_BUILD=1
  fi
done

export NODE_ENV=production
export PORT="${PORT:-3000}"
export LLAMA_SWAP_URL="${LLAMA_SWAP_URL:-http://127.0.0.1:8888}"
export COMFY_URL="${COMFY_URL:-http://127.0.0.1:8188}"

if [ ! -d "$REPO/node_modules" ]; then
  echo "[start] installing dependencies..."
  (cd "$REPO" && pnpm install --frozen-lockfile)
fi

if [ "$SKIP_BUILD" -eq 0 ] || [ ! -f "$REPO/apps/webuiapps/dist/index.html" ]; then
  echo "[start] building frontend..."
  (cd "$REPO" && pnpm --filter @openroom/webuiapps build)
fi

echo "[start] OpenBloom : http://localhost:${PORT} (data ${OPENROOM_DATA_DIR:-~/.openroom})"
cd "$REPO"
exec pnpm --filter @openroom/webuiapps preview
