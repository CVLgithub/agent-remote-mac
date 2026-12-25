#!/usr/bin/env bash
# Checks the finished app, first with our own reader (check-app.mjs), then independently with Apple's tools. macOS only.
#   scripts/check-package.sh "out/Agent Remote.app"
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app="${1:?path of the .app}"
fail=0
bad() { echo "::error::$*"; fail=1; }

# Mach-O files, client only, Info.plist, asar integrity and the fuses read back from the binary.
node "$root/scripts/check-app.mjs" "$app" || fail=1

count=0
while IFS= read -r -d '' file; do
  [[ "$(file -b "$file")" == *Mach-O* ]] || continue
  count=$((count + 1))
  name="${file#"$app/"}"
  archs="$(lipo -archs "$file")"
  [[ " $archs " == *" x86_64 "* ]] || bad "$name is built for $archs, not x86_64"
  # Old files carry LC_VERSION_MIN_MACOSX ("version"), newer ones LC_BUILD_VERSION ("minos").
  minimum="$(vtool -arch x86_64 -show-build "$file" | awk '$1=="minos"||$1=="version"{print $2; exit}')"
  if [[ ! "$minimum" =~ ^10\.([0-9]+)(\.[0-9]+)?$ ]] || ((BASH_REMATCH[1] > 15)); then
    bad "$name needs macOS ${minimum:-unknown}"
  fi
done < <(find "$app" -type f -print0)
((count >= 10)) || bad "Apple's tools only saw $count Mach-O files"

minimum="$(plutil -extract LSMinimumSystemVersion raw "$app/Contents/Info.plist")"
[[ "$minimum" == 10.15 ]] || bad "LSMinimumSystemVersion is $minimum"
plutil -lint "$app/Contents/Info.plist" >/dev/null || bad "Info.plist is broken"

codesign --verify --deep --strict "$app" || bad "the signature is not valid"
codesign -dv "$app" 2>&1 | grep -q "Signature=adhoc" || bad "the app is not signed ad hoc"

((fail == 0)) && echo "Apple's tools agree: $count Mach-O files, x86_64, macOS 10.15 or older, signed ad hoc."
exit "$fail"
