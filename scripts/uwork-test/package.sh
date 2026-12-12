#!/bin/bash
# Run in a clean, built checkout. The app remains available for local verification.
set -euo pipefail
cd "$(dirname "$0")/../.."
test "$(uname -sm)" = 'Darwin arm64'
test -n "$UWORK_TEST_RECIPIENT"
test -f dist/uwork-login.html
test -f dist-electron/uworkLoginPreload.js
grep -qF -- "$UWORK_TEST_RECIPIENT" dist-electron/main.js
out=$1
mkdir -p "$out"
out=$(cd "$out" && pwd)
version=$(node -p 'require("./package.json").version')
if [ "$#" -gt 1 ]; then
  test "$2" = '--bootstrap'
  version="$version-rc.1"
fi
export LOBSTERAI_BUILD_OUTPUT_DIR="$out/build"
export CSC_IDENTITY_AUTO_DISCOVERY=false
node_modules/.bin/electron-builder --mac dir --arm64 \
  --config scripts/electron-builder-config.cjs \
  --config.electronDist="$PWD/node_modules/electron/dist" \
  --config.mac.sign="$PWD/scripts/uwork-test/adhoc-sign.cjs" \
  --config.extraMetadata.version="$version" --publish never
app="$out/build/mac-arm64/UWork 企业版.app"
info="$app/Contents/Info.plist"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$info")" = 'io.github.jas0nxlee.uwork.enterprise'
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$info")" = "$version"
test "$(lipo -archs "$app/Contents/MacOS/UWork 企业版")" = arm64
codesign --verify --deep --strict "$app"
mkdir "$out/image"
mv "$app" "$out/image/"
ln -s /Applications "$out/image/Applications"
cd "$out"
dmg="UWork-Enterprise-$version-mac-arm64.dmg"
hdiutil create -volname 'UWork 企业版' -srcfolder image -format UDZO -fs HFS+ "$dmg"
hdiutil verify "$dmg"
shasum -a 256 "$dmg" | tee "$dmg.sha256"
