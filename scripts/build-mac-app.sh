#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RELEASE_DIR="$ROOT_DIR/release"
APP_DIR="$RELEASE_DIR/KiwaStudio-macOS"

echo "Building KiwaStudio production bundle..."
cd "$ROOT_DIR"
npm run build

rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"

cp -R "$ROOT_DIR/dist" "$APP_DIR/dist"
cp -R "$ROOT_DIR/src" "$APP_DIR/src"
cp -R "$ROOT_DIR/public" "$APP_DIR/public" 2>/dev/null || true
cp -R "$ROOT_DIR/media" "$APP_DIR/media" 2>/dev/null || true
cp "$ROOT_DIR/package.json" "$APP_DIR/package.json"
cp "$ROOT_DIR/package-lock.json" "$APP_DIR/package-lock.json" 2>/dev/null || true
cp "$ROOT_DIR/vite.config.ts" "$APP_DIR/vite.config.ts"
cp "$ROOT_DIR/tsconfig.json" "$APP_DIR/tsconfig.json" 2>/dev/null || true

cat << 'EOF' > "$APP_DIR/Start KiwaStudio.command"
#!/usr/bin/env bash
cd "$(dirname "$0")"
if [ ! -d "node_modules" ]; then
  echo "Installing dependencies (first launch)..."
  npm install --omit=dev
fi
echo "Starting KiwaStudio on http://127.0.0.1:3007 ..."
open "http://127.0.0.1:3007"
npx vite preview --port=3007 --host=127.0.0.1
EOF
chmod +x "$APP_DIR/Start KiwaStudio.command"

cd "$RELEASE_DIR"
rm -f KiwaStudio-macOS.zip
zip -r -q KiwaStudio-macOS.zip KiwaStudio-macOS

echo "Created $RELEASE_DIR/KiwaStudio-macOS.zip"
