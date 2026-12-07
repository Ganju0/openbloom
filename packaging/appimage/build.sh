#!/usr/bin/env bash
# Build a self-contained OpenBloom AppImage from this tree.
#
# Output: dist-appimage/OpenBloom-<arch>.AppImage
# Overrides: NODE_VERSION, OUT_DIR
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
CACHE="$HERE/.cache"
WORK="$HERE/.work"
APP_DIR="$WORK/OpenBloom.AppDir"
OUT_DIR="${OUT_DIR:-$ROOT/dist-appimage}"
NODE_VERSION="${NODE_VERSION:-22.23.5}"

case "$(uname -m)" in
  x86_64) NODE_ARCH=x64; APPIMAGE_ARCH=x86_64 ;;
  aarch64 | arm64) NODE_ARCH=arm64; APPIMAGE_ARCH=aarch64 ;;
  *)
    echo "unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

mkdir -p "$CACHE" "$OUT_DIR"
rm -rf "$WORK"
mkdir -p "$APP_DIR/usr/bin" "$APP_DIR/usr/share/openbloom"

echo "[appimage] building frontend"
(cd "$ROOT" && pnpm install --frozen-lockfile && pnpm --filter @openroom/webuiapps build)

echo "[appimage] fetching node v$NODE_VERSION ($NODE_ARCH)"
NODE_TAR="$CACHE/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
if [ ! -f "$NODE_TAR" ]; then
  curl -fL --retry 3 -o "$NODE_TAR" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
fi
tar -xJf "$NODE_TAR" -C "$CACHE"
cp "$CACHE/node-v$NODE_VERSION-linux-$NODE_ARCH/bin/node" "$APP_DIR/usr/bin/node"

echo "[appimage] assembling AppDir"
rsync -a "$ROOT/package.json" "$ROOT/pnpm-workspace.yaml" "$APP_DIR/usr/share/openbloom/"
rsync -a "$ROOT/node_modules" "$APP_DIR/usr/share/openbloom/"
rsync -a --exclude 'logs' "$ROOT/apps" "$APP_DIR/usr/share/openbloom/"
rsync -a "$ROOT/packages" "$APP_DIR/usr/share/openbloom/"
install -m 755 "$HERE/AppRun" "$APP_DIR/AppRun"
install -m 644 "$HERE/openbloom.desktop" "$APP_DIR/openbloom.desktop"
install -m 644 "$ROOT/apps/webuiapps/public/favicon.png" "$APP_DIR/openbloom.png"

echo "[appimage] fetching appimagetool"
TOOL="$CACHE/appimagetool-$APPIMAGE_ARCH.AppImage"
if [ ! -x "$TOOL" ]; then
  curl -fL --retry 3 -o "$TOOL" "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-$APPIMAGE_ARCH.AppImage"
  chmod +x "$TOOL"
fi

echo "[appimage] packaging"
ARCH="$APPIMAGE_ARCH" "$TOOL" --appimage-extract-and-run "$APP_DIR" "$OUT_DIR/OpenBloom-$APPIMAGE_ARCH.AppImage"
echo "[appimage] wrote $OUT_DIR/OpenBloom-$APPIMAGE_ARCH.AppImage"
