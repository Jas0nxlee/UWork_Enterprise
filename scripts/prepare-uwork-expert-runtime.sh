#!/usr/bin/env bash
# Prepare relocatable Mac arm64 dependencies for the engineering expert presets.
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
cd "$project"
cache="$project/node_modules/.cache/uwork-expert-runtime"
mkdir -p "$cache"
[ "$(uname -sm)" = 'Darwin arm64' ] || { echo 'Prepare this payload on an Apple Silicon Mac.' >&2; exit 1; }
node_version=$(node -p 'process.versions.node')
core="$project/node_modules/playwright-core"
pw_version=$(node -p "require('./node_modules/playwright-core/package.json').version")
fingerprint=$(shasum -a 256 scripts/prepare-uwork-expert-runtime.sh scripts/uwork-expert-python.lock | shasum -a 256 | cut -c1-24)
target="$cache/$node_version-$pw_version-$fingerprint"
if [ -f "$target/.complete" ]; then echo "$target"; exit 0; fi
tmp=$(mktemp -d "$cache/staging.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
root="$tmp/runtime"
mkdir -p "$root/bin" "$root/browsers"
# Use the official architecture-specific Node package, including its license.
packaged_node=$(node -p "require('path').resolve(process.execPath, '../../node_modules/node-bin-darwin-arm64')")
if [ -f "$packaged_node/LICENSE" ] && cmp -s "$(node -p 'process.execPath')" "$packaged_node/bin/node"; then
  cp "$packaged_node/bin/node" "$root/bin/node"
  cp "$packaged_node/LICENSE" "$root/NODE-LICENSE"
else
  npm pack "node-bin-darwin-arm64@$node_version" --prefer-offline --pack-destination "$tmp" --silent >&2
  tar -xzf "$tmp/node-bin-darwin-arm64-$node_version.tgz" -C "$root" --strip-components 1 package/bin/node package/LICENSE
  mv "$root/LICENSE" "$root/NODE-LICENSE"
fi
cp -R "$core" "$root/playwright-core"
browser_cache=${PLAYWRIGHT_BROWSERS_PATH:-"$HOME/Library/Caches/ms-playwright"}
revision() { node -p "require('./node_modules/playwright-core/browsers.json').browsers.find(x=>x.name===process.argv[1]).revision" "$1"; }
ffmpeg="ffmpeg-$(revision ffmpeg)"
chromium_id="chromium-$(revision chromium)"
if [ ! -f "$browser_cache/$chromium_id/INSTALLATION_COMPLETE" ] || [ ! -x "$browser_cache/$ffmpeg/ffmpeg-mac" ]; then
  browser_cache="$cache/browser-downloads"
  PLAYWRIGHT_BROWSERS_PATH="$browser_cache" node "$core/cli.js" install chromium --no-shell >&2
fi
chromium="$browser_cache/$chromium_id"
ditto "$chromium/chrome-mac-arm64" "$root/chromium"
cp -R "$browser_cache/$ffmpeg" "$root/browsers/$ffmpeg"
browser="$root/chromium/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
"$browser" --version >&2
# Start with a private clean interpreter so no user packages or settings enter the installer.
release=20251007
archive=cpython-3.12.11+${release}-aarch64-apple-darwin-install_only_stripped.tar.gz
checksum=407fa242942a7ba5d91899abc562fc9897f7a0376f8d2060285e8c0560323f19
mkdir -p "$cache/downloads" "$cache/wheels" "$root/python"
distribution="$cache/downloads/$archive"
verify_archive() { [ "$(shasum -a 256 "$1" | cut -d' ' -f1)" = "$checksum" ]; }
if [ ! -f "$distribution" ] || ! verify_archive "$distribution"; then
  curl -fLsS --retry 3 "https://github.com/astral-sh/python-build-standalone/releases/download/$release/$archive" -o "$tmp/python.tar.gz"
  verify_archive "$tmp/python.tar.gz" || { echo "Invalid Python archive checksum" >&2; exit 1; }
  mv "$tmp/python.tar.gz" "$distribution"
fi
tar -xzf "$distribution" --strip-components=1 -C "$root/python"
pip=("$root/python/bin/python3.12" -IB -m pip --disable-pip-version-check)
requirements=(--only-binary=:all: --require-hashes -r scripts/uwork-expert-python.lock)
if ! "${pip[@]}" install --dry-run --ignore-installed --no-index --find-links "$cache/wheels" "${requirements[@]}" >&2; then
  "${pip[@]}" download --dest "$cache/wheels" "${requirements[@]}" >&2
fi
"${pip[@]}" install --no-compile --no-index --find-links "$cache/wheels" --target "$root/python/lib/python3.12/site-packages" "${requirements[@]}" >&2
"$root/python/bin/python3.12" -IB -c 'import pandas, openpyxl, numpy' >&2
"$root/bin/node" "$root/playwright-core/lib/tools/cli-client/cli.js" --version >&2
touch "$root/.complete"
# A parallel build can have finished preparing the same immutable payload.
python3 - "$root" "$target" <<'PY'
import os, sys
try:
    os.rename(sys.argv[1], sys.argv[2])
except OSError:
    if not os.path.isfile(os.path.join(sys.argv[2], '.complete')):
        raise
PY
echo "$target"
