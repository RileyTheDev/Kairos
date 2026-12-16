#!/usr/bin/env bash
# Package the extension.
#   scripts/build.sh                  → dist/kairos-<version>.xpi (Firefox)
#   scripts/build.sh --target chrome  → dist/chrome/ (unpacked) and
#                                       dist/kairos-chrome-<version>.zip (Chrome Web Store, Edge Add-ons)
# (an .xpi is a zip with manifest.json at the root).
set -euo pipefail
cd "$(dirname "$0")/.."

target=firefox
if [[ "${1:-}" == "--target" ]]; then target="${2:-firefox}"; fi

version=$(node -p "require('./manifest.json').version")

# Copies packages/ (core, profiles, blocklist, icons, fonts) into this folder.
node scripts/sync-packages.js
node scripts/gen-manifest.js >/dev/null
npm test --silent >/dev/null
mkdir -p dist

if [[ "$target" == "chrome" ]]; then
  stage="dist/chrome"
  out="dist/kairos-chrome-${version}.zip"
  rm -rf "$stage" "$out"
  mkdir -p "$stage"
  cp ../../LICENSE "$stage/"
  cp -r src "$stage/"
  mkdir -p "$stage/icons"
  find icons -maxdepth 1 -type f ! -name 'icon-small.svg' -exec cp {} "$stage/icons/" \;
  node scripts/gen-manifest.js --target chrome --out "$stage" >/dev/null
  (cd "$stage" && zip -q -r -X "../../$out" . -x '*.DS_Store')
  echo "Built $out ($(du -h "$out" | cut -f1)); unpacked in $stage"
  exit 0
fi

out="dist/kairos-${version}.xpi"
rm -f "$out"
zip -q -r -X "$out" manifest.json icons src \
  -x 'icons/icon-small.svg' '*.DS_Store'
# The license sits at the repository root; add it at the package root.
(cd ../.. && zip -q -X "apps/extension/$out" LICENSE)
echo "Built $out ($(du -h "$out" | cut -f1))"
