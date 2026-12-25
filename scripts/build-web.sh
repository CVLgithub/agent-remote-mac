#!/usr/bin/env bash
# Builds the patched web UI into dist/web. The upstream checkout is reset before and after.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dir="${UPSTREAM_DIR:-$root/build/upstream}"
bash "$root/scripts/fetch-upstream.sh"

# One build at a time per checkout: patches are applied in place.
if command -v flock >/dev/null; then exec 9>"$dir.lock"; flock 9; fi
reset() { git -C "$dir" checkout -q -- . && git -C "$dir" clean -fdq -- apps packages; }
reset
trap reset EXIT

node "$root/scripts/make-icons.mjs"
rm -rf "$dir/apps/web/public"
cp -R "$root/web/overlay/." "$dir/"
cp "$root"/dist/icons/*.png "$root/dist/icons/favicon.ico" "$dir/apps/web/public/"
for patch in "$root"/web/patches/*.patch; do
  echo "Applying $(basename "$patch")"
  git -C "$dir" apply --whitespace=nowarn "$patch"
done

tag="$(node -p 'require(process.argv[1]).tag' "$root/upstream.json")"
rm -rf "$root/dist/web"
# Without these keys Clerk, T3 Connect and relay tracing are never loaded.
(
  cd "$dir/apps/web"
  env -u VITE_CLERK_PUBLISHABLE_KEY -u T3CODE_CLERK_PUBLISHABLE_KEY -u T3CODE_RELAY_URL -u GITHUB_REPOSITORY \
    APP_VERSION="${tag#v}" T3CODE_WEB_SOURCEMAP=false \
    node_modules/.bin/vp build --outDir "$root/dist/web" --emptyOutDir --logLevel warn
)
echo "Web UI ${tag#v} built in dist/web ($(du -sh "$root/dist/web" | cut -f1))"
