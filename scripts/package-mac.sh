#!/usr/bin/env bash
# Turns the prebuilt Electron for Intel Macs plus dist/app and dist/web into "Agent Remote.app" and a ZIP. macOS only.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
name="Agent Remote"
id="io.github.cvlgithub.agent-remote"
version="${APP_VERSION:-$(node -p 'require("./package.json").version')}"
electron="$(node -p 'require("./package.json").devDependencies.electron')"
out="$root/out"
app="$out/$name.app"

[[ -f dist/app/main.cjs && -f dist/web/index.html ]] || { echo "ERROR: build dist/app and dist/web first." >&2; exit 1; }

# The archive is checked against the hash pinned in the npm package of the same version.
archive="electron-v$electron-darwin-x64.zip"
cache="${ELECTRON_CACHE:-$root/build/electron}"
mkdir -p "$cache"
expected="$(node -p 'require("electron/checksums.json")[process.argv[1]]' "$archive")"
if [[ "$(shasum -a 256 "$cache/$archive" 2>/dev/null | cut -d' ' -f1)" != "$expected" ]]; then
  curl -fsSL --retry 3 -o "$cache/$archive" "https://github.com/electron/electron/releases/download/v$electron/$archive"
  [[ "$(shasum -a 256 "$cache/$archive" | cut -d' ' -f1)" == "$expected" ]] || { echo "ERROR: checksum of $archive is wrong." >&2; exit 1; }
fi

rm -rf "$out"
mkdir -p "$out"
ditto -x -k "$cache/$archive" "$out/electron"
mv "$out/electron/Electron.app" "$app"

set_key() { plutil -replace "$2" -string "$3" "$1"; }
frameworks="$app/Contents/Frameworks"
for suffix in "" " (GPU)" " (Plugin)" " (Renderer)"; do
  helper="$frameworks/$name Helper$suffix.app"
  mv "$frameworks/Electron Helper$suffix.app" "$helper"
  mv "$helper/Contents/MacOS/Electron Helper$suffix" "$helper/Contents/MacOS/$name Helper$suffix"
  plist="$helper/Contents/Info.plist"
  kind="$(tr -d ' ()' <<<"$suffix")"
  set_key "$plist" CFBundleIdentifier "$id.helper${kind:+.$kind}"
  set_key "$plist" CFBundleName "$name Helper$suffix"
  set_key "$plist" CFBundleExecutable "$name Helper$suffix"
  set_key "$plist" CFBundleDisplayName "$name Helper$suffix"
done

mv "$app/Contents/MacOS/Electron" "$app/Contents/MacOS/$name"
resources="$app/Contents/Resources"
rm -f "$resources/default_app.asar" "$resources/electron.icns"
cp dist/icons/icon.icns "$resources/icon.icns"
plist="$app/Contents/Info.plist"
set_key "$plist" CFBundleIdentifier "$id"
set_key "$plist" CFBundleName "$name"
set_key "$plist" CFBundleDisplayName "$name"
set_key "$plist" CFBundleExecutable "$name"
set_key "$plist" CFBundleIconFile "icon.icns"
set_key "$plist" CFBundleShortVersionString "$version"
set_key "$plist" CFBundleVersion "$version"
set_key "$plist" CFBundleDevelopmentRegion "de"
set_key "$plist" LSMinimumSystemVersion "10.15"
set_key "$plist" LSApplicationCategoryType "public.app-category.developer-tools"
set_key "$plist" NSHumanReadableCopyright "Inoffizieller Client, nicht mit T3 Tools, Inc. verbunden."
set_key "$plist" NSMicrophoneUsageDescription "Agent Remote nimmt nur auf, wenn du die Spracheingabe startest. Den Text erkennt dein verbundener Rechner."
for key in NSCameraUsageDescription NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription NSAudioCaptureUsageDescription; do
  plutil -remove "$key" "$plist" 2>/dev/null || true
done
plutil -lint "$plist"

mkdir -p "$resources/app" "$resources/licenses"
cp dist/app/main.cjs dist/app/preload.cjs dist/app/package.json "$resources/app/"
cp -R dist/web "$resources/app/web"
cp LICENSE "$resources/licenses/Agent-Remote.txt"
cp LICENSES/T3-Code-MIT.txt "$resources/licenses/"
cp "$out/electron/LICENSE" "$resources/licenses/Electron.txt"
cp "$out/electron/LICENSES.chromium.html" "$resources/licenses/"
rm -rf "$out/electron"
xattr -cr "$app"

# There is no Apple developer account: an ad-hoc signature is what lets the app start at all after Gatekeeper is told to.
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict --verbose=1 "$app"

zip="Agent-Remote-$version-macos10.15-x64.zip"
ditto -c -k --sequesterRsrc --keepParent "$app" "$out/$zip"
(cd "$out" && shasum -a 256 "$zip" | tee "$zip.sha256")
du -sh "$app" "$out/$zip"
