#!/usr/bin/env bash
# Checks the finished app: every Mach-O file runs on an Intel Mac with macOS 10.15, the signature is valid,
# and nothing in it could act as a T3 server, an agent or a second runtime. macOS only.
#   scripts/check-package.sh "out/Agent Remote.app"
set -euo pipefail
app="${1:?path of the .app}"
fail=0
bad() { echo "::error::$*"; fail=1; }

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
  echo "ok  macOS ${minimum}  ${archs}  ${name}"
done < <(find "$app" -type f -print0)
((count >= 10)) || bad "only $count Mach-O files found; the check itself looks broken"

minimum="$(plutil -extract LSMinimumSystemVersion raw "$app/Contents/Info.plist")"
[[ "$minimum" == 10.15 ]] || bad "LSMinimumSystemVersion is $minimum"
plutil -extract NSMicrophoneUsageDescription raw "$app/Contents/Info.plist" >/dev/null || bad "the microphone text is missing"

codesign --verify --deep --strict "$app" || bad "the signature is not valid"
codesign -dv "$app" 2>&1 | grep -q "Signature=adhoc" || bad "the app is not signed ad hoc"

# A client only: no server, no provider CLI, no native modules, no package folders.
while IFS= read -r file; do
  bad "does not belong into a pure client: ${file#"$app/"}"
done < <(find "$app/Contents/Resources" \( -name node_modules -o -name '*.node' -o -name 'bin.mjs' -o -path '*apps/server*' \
  -o -name 't3' -o -name 'node' -o -name 'codex*' -o -name 'claude' -o -name 'opencode*' -o -name 'fx' \) -not -path '*/web/assets/*')
extra="$(ls "$app/Contents/Resources/app" | sort | tr '\n' ' ')"
[[ "$extra" == "main.cjs package.json preload.cjs web " ]] || bad "unexpected files next to the app code: $extra"
[[ ! -e "$app/Contents/Resources/app-update.yml" ]] || bad "an updater configuration is included"

((fail == 0)) && echo "Checked $count Mach-O files: x86_64, macOS 10.15 or older, signed ad hoc, client only."
exit "$fail"
