#!/usr/bin/env bash
# Prints the path of the prebuilt Electron archive for a platform (linux-x64 or darwin-x64), downloading it if needed.
# The hash comes from the pinned npm package. Electron's own installer stops silently half-way under Node 26.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
electron="$(node -p 'require("./package.json").devDependencies.electron')"
archive="electron-v$electron-${1:?linux-x64 or darwin-x64}.zip"
cache="${ELECTRON_CACHE:-$root/build/electron}"
expected="$(node -p 'require("electron/checksums.json")[process.argv[1]]' "$archive")"
matches() { [[ "$(shasum -a 256 "$cache/$archive" 2>/dev/null | cut -d' ' -f1)" == "$expected" ]]; }
if ! matches; then
  mkdir -p "$cache"
  curl -fsSL --retry 3 -o "$cache/$archive" "https://github.com/electron/electron/releases/download/v$electron/$archive"
  matches || { echo "ERROR: checksum of $archive is wrong." >&2; exit 1; }
fi
echo "$cache/$archive"
