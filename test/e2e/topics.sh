#!/usr/bin/env bash
# Runs the tests that cover one topic each, two at a time, with the settings of run.mjs (APP, SERVERS, OUT).
#   test/e2e/topics.sh                  all of them
#   test/e2e/topics.sh storage surface  only these
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ $# -gt 0 ] || set -- connections versions storage surface security ports extras window
logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT
# Each log is printed in one piece when its test is done. xargs fails when one of them did.
printf '%s\n' "$@" | HERE="$here" LOGS="$logs" xargs -P 2 -I{} bash -c '
  code=0; node "$HERE/$1.mjs" > "$LOGS/$1.log" 2>&1 || code=1
  printf "=== %s\n%s\n" "$1" "$(cat "$LOGS/$1.log")"; exit $code' _ {}
