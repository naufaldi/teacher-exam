#!/usr/bin/env bash
# Runs the full local D1 rehearsal on a disposable copy of the repository with a synthetic conflicting
# developer .env and .dev.vars at its root. Proves the rehearsal ignores them, leaves them unchanged,
# and never logs their canary values. Never touches the real repository root.
# Usage: bash scripts/d1-rehearsal/with-conflicting-env.sh [work-dir]
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/teacher-exam-d1-fixture.XXXXXX")
work=${1:-$tmp/work}
mkdir -p "$work"
work=$(cd "$work" && pwd)
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT

copy="$tmp/repo"
mkdir -p "$copy"
git -C "$root" ls-files -z --cached --others --exclude-standard -- . \
  ':(exclude,glob)**/.env' ':(exclude,glob)**/.env.*' \
  ':(exclude,glob)**/.dev.vars' ':(exclude,glob)**/.dev.vars.*' |
  tar --null -C "$root" -T - -c | tar -x -C "$copy"
cp -a "$root/.git" "$copy/.git"
for dir in . apps/api apps/web packages/db packages/shared packages/ui; do
  if [ -d "$root/$dir/node_modules" ]; then
    ln -s "$root/$dir/node_modules" "$copy/$dir/node_modules"
  fi
done

canary_secret=canary-session-secret-0123456789abcdef
canary_openai_url=http://127.0.0.1:1/v1
cat > "$copy/.env" <<EOF
SESSION_SECRET=$canary_secret
APP_URL=http://localhost:5173
GOOGLE_CLIENT_ID=canary-google-client
GOOGLE_CLIENT_SECRET=canary-google-secret
AI_PROVIDER=anthropic
OPENAI_API_KEY=sk-canary-not-used
OPENAI_BASE_URL=$canary_openai_url
DATABASE_URL=postgresql://canary:canary@127.0.0.1:1/canary
DEV_AUTH_ENABLED=true
DEV_AUTH_EMAIL=dev@guru.local
DEV_AUTH_PASSWORD=change-me-dev-only
VITE_DEV_AUTH=true
VITE_SENTRY_DSN=https://canary.invalid/1
SUPER_ADMIN_EMAIL=canary-admin@example.test
SUPER_ADMIN_PASSWORD=canary-admin-password-123
CLOUDFLARE_ENV=production
CLOUDFLARE_INCLUDE_PROCESS_ENV=true
EOF
cat > "$copy/.dev.vars" <<EOF
DEV_AUTH_ENABLED=true
DEV_AUTH_EMAIL=dev@guru.local
DEV_AUTH_PASSWORD=change-me-dev-only
OPENAI_BASE_URL=$canary_openai_url
SESSION_SECRET=$canary_secret
APP_URL=http://localhost:5173
EOF
before_env=$(sha256sum "$copy/.env" | cut -d' ' -f1)
before_dev=$(sha256sum "$copy/.dev.vars" | cut -d' ' -f1)

log="$work/fixture-rehearsal.log"
set +e
(cd "$copy" && bash scripts/d1-rehearsal/run.sh "$work") >"$log" 2>&1
code=$?
set -e
if [ "$code" -ne 0 ]; then
  echo "fixture rehearsal failed (exit $code)" >&2
  tail -60 "$log" >&2
  exit "$code"
fi

after_env=$(sha256sum "$copy/.env" | cut -d' ' -f1)
after_dev=$(sha256sum "$copy/.dev.vars" | cut -d' ' -f1)
if [ "$before_env" != "$after_env" ] || [ "$before_dev" != "$after_dev" ]; then
  echo "fixture files changed during the rehearsal" >&2
  exit 1
fi

canary_pattern='canary-session-secret|canary-google|sk-canary|127\.0\.0\.1:1/v1|canary\.invalid|canary-admin'
if grep -R -q -E "$canary_pattern" "$log" "$work/wrangler-dev.log" "$work/journey.json" "$copy/apps/web/dist"; then
  echo "fixture canary leaked into rehearsal output" >&2
  grep -R -n -E "$canary_pattern" "$log" "$work/wrangler-dev.log" "$work/journey.json" "$copy/apps/web/dist" >&2 || true
  exit 1
fi
if grep -E 'Using secrets defined in ' "$work/wrangler-dev.log" | grep -v 'rehearsal\.env' | grep -q .; then
  echo "wrangler dev loaded a developer env file" >&2
  grep -n 'Using secrets defined in ' "$work/wrangler-dev.log" >&2
  exit 1
fi
if ! grep -q 'env.DB (teacher-exam-rehearsal)' "$work/wrangler-dev.log" ||
  ! grep -q 'env.FILES (teacher-exam-rehearsal-files)' "$work/wrangler-dev.log"; then
  echo "wrangler dev did not use the synthetic D1/R2 targets" >&2
  grep -n 'env\.' "$work/wrangler-dev.log" >&2 || true
  exit 1
fi

node -e '
  const fs = require("node:fs")
  const journey = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
  const dev = journey.steps.find((step) => step.step.startsWith("dev login"))
  if (!dev || !dev.ok || ![403, 404].includes(dev.detail?.devLogin)) {
    console.error("dev login check did not stay closed:", JSON.stringify(dev))
    process.exit(1)
  }
  const requests = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").filter(Boolean)
  if (requests.length === 0) {
    console.error("fake OpenAI received no requests")
    process.exit(1)
  }
  console.log(
    `fixture rehearsal ok: ${journey.steps.length} steps, devLogin ${dev.detail.devLogin}, fake OpenAI requests ${requests.length}`
  )
' "$work/journey.json" "$work/fake-openai.jsonl"
