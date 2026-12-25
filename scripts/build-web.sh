#!/usr/bin/env bash
# Builds the patched web UI into dist/web. The upstream checkout is reset before and after.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dir="${UPSTREAM_DIR:-$root/build/upstream}"

# The result only depends on these inputs, so an unchanged tree is not built twice. FORCE=1 builds anyway.
key="$(cd "$root" && find upstream.json web build-resources scripts/build-web.sh scripts/make-icons.mjs -type f -print0 |
  LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -d' ' -f1)"
if [ -z "${FORCE:-}" ] && [ -f "$root/dist/web/index.html" ] && [ "$(cat "$root/dist/web.key" 2>/dev/null)" = "$key" ]; then
  echo "Web UI is up to date."
  exit 0
fi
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
cat "$root/web/electron32.css" >> "$dir/apps/web/src/index.css"
rm -rf "$root/dist/web" "$root/dist/web.key"
# Without these keys Clerk, T3 Connect and relay tracing are never loaded.
(
  cd "$dir/apps/web"
  env -u VITE_CLERK_PUBLISHABLE_KEY -u T3CODE_CLERK_PUBLISHABLE_KEY -u T3CODE_RELAY_URL -u GITHUB_REPOSITORY \
    APP_VERSION="${tag#v}" T3CODE_WEB_SOURCEMAP=false \
    node_modules/.bin/vp build --outDir "$root/dist/web" --emptyOutDir --logLevel warn
)
echo "$key" > "$root/dist/web.key"
echo "Web UI ${tag#v} built in dist/web ($(du -sh "$root/dist/web" | cut -f1))"
