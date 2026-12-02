#!/usr/bin/env bash
# Start OpenBloom. One process: Vite serves the app and all /api routes
# (llama-swap control, ComfyUI proxy, data, LLM proxy).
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

export NODE_ENV=development
export LLAMA_SWAP_URL="${LLAMA_SWAP_URL:-http://127.0.0.1:8888}"
export COMFY_URL="${COMFY_URL:-http://127.0.0.1:8189}"

if [ ! -d "$REPO/node_modules" ]; then
  echo "[run] installing dependencies (first run)..."
  (cd "$REPO" && pnpm install --frozen-lockfile)
fi

echo "[run] web app : http://localhost:3000  (llama-swap ${LLAMA_SWAP_URL}, comfy ${COMFY_URL})"
echo "[run] APIs are served in-process; no sidecar."

cd "$REPO"
exec pnpm --filter @openroom/webuiapps dev
