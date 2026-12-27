#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../apps/api"
scratch=$(mktemp -d)
export DATABASE_URL="file:$scratch/smoke.sqlite"
export API_PORT=31987 APP_URL=http://localhost:5173
export SESSION_SECRET="$(openssl rand -hex 32)"
export GOOGLE_CLIENT_ID=smoke GOOGLE_CLIENT_SECRET=smoke
export AI_PROVIDER=openai OPENAI_API_KEY=smoke OPENAI_BASE_URL=http://127.0.0.1:1

node --import tsx/esm src/index.ts &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" || true
  rm -rf "$scratch"
}
trap cleanup EXIT

for attempt in {1..30}; do
  kill -0 "$pid" || exit 1
  if [[ -s "$scratch/smoke.sqlite" ]] && curl -fsS --max-time 2 "http://127.0.0.1:$API_PORT/api/health" |
    grep -q '"service":"teacher-exam-api"'; then
    exit 0
  fi
  sleep 1
done
echo "API did not become healthy with a fresh SQLite database" >&2
exit 1
