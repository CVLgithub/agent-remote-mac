#!/usr/bin/env bash
# "Agent Remote.app" and its ZIP for Intel Macs. Needs dist/app and dist/web; the work is in package.mjs.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ -f "$root/dist/app/main.cjs" && -f "$root/dist/web/index.html" ]] || { echo "ERROR: build dist/app and dist/web first." >&2; exit 1; }
exec node "$root/scripts/package.mjs" darwin
