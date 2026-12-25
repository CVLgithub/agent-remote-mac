#!/usr/bin/env bash
# Checks out the pinned upstream release and installs only what the web UI needs.
# UPSTREAM_DIR may point at a shared checkout; it is reused when it already has the right commit.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
read -r repository tag commit < <(node -p 'const u=require(process.argv[1]);[u.repository,u.tag,u.commit].join(" ")' "$root/upstream.json")
dir="${UPSTREAM_DIR:-$root/build/upstream}"

if [[ "$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)" != "$commit" ]]; then
  rm -rf "$dir"
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$tag" "$repository" "$dir"
  actual="$(git -C "$dir" rev-parse HEAD)"
  if [[ "$actual" != "$commit" ]]; then
    echo "ERROR: $tag points at $actual, upstream.json pins $commit." >&2
    exit 1
  fi
fi
if [[ ! -e "$dir/apps/web/node_modules/.bin/vp" ]]; then
  (cd "$dir" && pnpm install --frozen-lockfile --ignore-scripts --filter '@t3tools/web...')
fi
echo "Upstream $tag ($commit) ready in $dir"
