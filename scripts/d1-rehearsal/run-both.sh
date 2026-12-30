#!/usr/bin/env bash
# Runs run.sh and with-conflicting-env.sh side by side on separate ports and work directories, then prints
# both logs. Fails when either rehearsal fails, after both have finished.
# Usage: bash scripts/d1-rehearsal/run-both.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
logs=$(mktemp -d "${TMPDIR:-/tmp}/teacher-exam-d1-both.XXXXXX")
trap 'rm -rf "$logs"' EXIT

bash "$here/run.sh" >"$logs/plain.log" 2>&1 &
plain=$!
# Wrangler downloads Chrome into the user cache on first use; two downloads into one cache corrupt it.
XDG_CACHE_HOME="$logs/cache" XDG_CONFIG_HOME="$logs/config" REHEARSAL_PORT=8788 REHEARSAL_AI_PORT=9912 \
  bash "$here/with-conflicting-env.sh" >"$logs/conflicting.log" 2>&1 &
conflicting=$!

plain_code=0
wait "$plain" || plain_code=$?
conflicting_code=0
wait "$conflicting" || conflicting_code=$?

printf '\n#### run.sh (exit %s)\n' "$plain_code"
cat "$logs/plain.log"
printf '\n#### with-conflicting-env.sh (exit %s)\n' "$conflicting_code"
cat "$logs/conflicting.log"

[ "$plain_code" -eq 0 ] && [ "$conflicting_code" -eq 0 ]
