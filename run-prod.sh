#!/usr/bin/env bash
# Build and serve OpenBloom from dist. One process: static assets + /api routes.
#
# Environment overrides:
#   LLAMA_SWAP_URL     default http://127.0.0.1:8888
#   LLAMA_SWAP_CONFIG  default /mnt/4TBNVME/AI/LLMs/configs/llama-swap-debian/config.yaml
#   COMFY_URL          default http://127.0.0.1:8189
#   OPENROOM_TERMINAL_ENABLED=1        enable the local terminal (off by default)
#   OPENROOM_TERMINAL_ALLOW_REMOTE=1   allow terminal from LAN/phone (unsafe without auth)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$ROOT"

# Optional local overrides (gitignored).
if [ -f "$REPO/.env.local" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$REPO/.env.local"
  set +a
fi

export NODE_ENV=production
export LLAMA_SWAP_URL="${LLAMA_SWAP_URL:-http://127.0.0.1:8888}"
export COMFY_URL="${COMFY_URL:-http://127.0.0.1:8189}"

if [ ! -d "$REPO/node_modules" ]; then
  echo "[run-prod] installing dependencies..."
  (cd "$REPO" && pnpm install --frozen-lockfile)
fi

echo "[run-prod] building..."
(cd "$REPO" && pnpm --filter @openroom/webuiapps build)

echo "[run-prod] serving http://localhost:3000 (dist + APIs, no sidecar)"
cd "$REPO"
exec pnpm --filter @openroom/webuiapps preview
