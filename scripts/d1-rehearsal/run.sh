#!/usr/bin/env bash
# Local-only Workers + D1 rehearsal with invented data. Touches no Cloudflare account, no production host
# and no paid API:
#   synthetic Postgres 16 at the production schema (LEGACY_REF) -> legacy-postgres-export.sh ->
#   db:import-legacy (verified SQLite) -> local D1 migrations + db:d1-load -> super admin bootstrap ->
#   wrangler dev (local D1 + R2) -> journey.mjs (teacher authoring, student delivery, grading, export,
#   storage, jobs, password super admin vs Google teachers, dev auth off) -> Postgres unchanged.
# Every Wrangler call runs through wrangler-isolated.sh with a disposable synthetic config in the work
# directory, so a developer's root .env/.dev.vars cannot enable dev login or change service targets.
# Needs Docker, pnpm install and git history containing LEGACY_REF.
# Usage: bash scripts/d1-rehearsal/run.sh [work-dir]
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=${1:-$(mktemp -d "${TMPDIR:-/tmp}/teacher-exam-d1-rehearsal.XXXXXX")}
legacy_ref=${LEGACY_REF:-ed5bf63}
port=${REHEARSAL_PORT:-8787}
ai_port=${REHEARSAL_AI_PORT:-9911}
pg=teacher-exam-rehearsal-pg-$$
guru_email=rehearsal.guru@example.test
guru_password=rehearsal-password-123
google_email=rehearsal.google@example.test
admin_email=rehearsal.admin@example.test
admin_password=rehearsal-admin-password-123
session_secret=rehearsal-session-secret-0123456789abcdef
database=teacher-exam-rehearsal
wrangler="$root/scripts/d1-rehearsal/wrangler-isolated.sh"
dev_pid=""
ai_pid=""

mkdir -p "$work"
work=$(cd "$work" && pwd)
config="$work/wrangler.rehearsal.jsonc"
env_file="$work/rehearsal.env"
cd "$root"

REHEARSAL_SESSION_SECRET="$session_secret" \
  node scripts/d1-rehearsal/rehearsal-config.mjs "$root" "$work" "$port" "$ai_port"
export REHEARSAL_REAL_WRANGLER="$root/node_modules/.bin/wrangler"
export REHEARSAL_WRANGLER_CONFIG="$config"
export REHEARSAL_WRANGLER_CWD="$work"
export REHEARSAL_WRANGLER_ENV_FILE="$env_file"
export WRANGLER_BIN="$wrangler"

cleanup() {
  if [ -n "$dev_pid" ]; then kill "$dev_pid" 2>/dev/null || true; wait "$dev_pid" 2>/dev/null || true; fi
  if [ -n "$ai_pid" ]; then kill "$ai_pid" 2>/dev/null || true; fi
  docker rm -f "$pg" >/dev/null 2>&1 || true
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
psql_pg() { docker exec -i "$pg" psql -h 127.0.0.1 -X -q -v ON_ERROR_STOP=1 -U rehearsal -d rehearsal "$@"; }
# pg_dump 16.10+ writes a random \restrict key per run; drop those two lines before hashing.
pg_checksum() {
  docker exec "$pg" pg_dump -h 127.0.0.1 -U rehearsal --no-owner rehearsal | grep -Ev '^\\(un)?restrict ' |
    sha256sum | cut -d' ' -f1
}

step "synthetic Postgres 16 at $legacy_ref"
docker run -d --name "$pg" -e POSTGRES_USER=rehearsal -e POSTGRES_PASSWORD=rehearsal -e POSTGRES_DB=rehearsal \
  postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do psql_pg -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
mkdir -p "$work/legacy"
git archive "$legacy_ref" packages/db/src/migrations | tar -x -C "$work/legacy"
for migration in $(ls "$work"/legacy/packages/db/src/migrations/*.sql | sort); do
  psql_pg < "$migration" >/dev/null
done
node scripts/d1-rehearsal/legacy-seed.mjs "$guru_email" "$guru_password" "$google_email" |
  psql_pg >/dev/null
before=$(pg_checksum)
echo "postgres pg_dump sha256 before: $before"

step "export (read-only snapshot)"
LEGACY_PSQL="docker exec -i $pg psql -h 127.0.0.1 -X -q -v ON_ERROR_STOP=1 -At -U rehearsal -d rehearsal" \
  sh scripts/legacy-postgres-export.sh "$work/legacy-export.jsonl"
tail -n 1 "$work/legacy-export.jsonl"

step "import into a verified SQLite file"
DATABASE_URL="file:$work/verified.sqlite" pnpm --silent --filter @teacher-exam/db db:import-legacy "$work/legacy-export.jsonl"
node -e '
  const Database = require(require.resolve("better-sqlite3", { paths: [process.argv[2]] }))
  const db = new Database(process.argv[1], { readonly: true })
  const roles = db.prepare("SELECT role, count(*) AS n FROM user GROUP BY role").all()
  const audits = db.prepare("SELECT count(*) AS n FROM admin_audit_log").get().n
  console.log("imported roles " + JSON.stringify(roles) + ", admin_audit_log rows " + audits)
  if (roles.length !== 1 || roles[0].role !== "teacher" || audits !== 0) process.exit(1)
' "$work/verified.sqlite" "$root/packages/db"

step "fresh local D1: migrations, load, rerun refusal"
"$wrangler" d1 migrations apply "$database" --local --persist-to "$work/state" >/dev/null
pnpm --silent --filter @teacher-exam/db db:d1-load "$work/verified.sqlite" --database "$database" --local \
  --persist-to "$work/state"
if pnpm --silent --filter @teacher-exam/db db:d1-load "$work/verified.sqlite" --database "$database" --local \
  --persist-to "$work/state" >"$work/rerun.log" 2>&1; then
  echo "second d1 load was expected to refuse" >&2
  exit 1
fi
grep -o 'refusing to load into a D1 database that already holds data[^.]*' "$work/rerun.log" | head -n 1

step "password super admin bootstrap on D1 (single admin rules)"
REHEARSAL_ADMIN_PASSWORD="$admin_password" REHEARSAL_D1_DATABASE="$database" \
  node scripts/d1-rehearsal/admin-bootstrap.mjs "$work/state" "$admin_email" "$google_email"

step "seed a 25-question sheet for the large copy"
"$wrangler" d1 execute "$database" --local --persist-to "$work/state" --yes --command "
  INSERT INTO exams (id, user_id, title, subject, grade, difficulty, status, topics)
  VALUES ('10000000-0000-4000-8000-000000000025', 'u-other', 'Lembar 25 Soal', 'matematika', 5, 'sedang', 'draft', '[\"Pecahan\"]');
  WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 25)
  INSERT INTO questions (id, exam_id, number, text, option_a, option_b, option_c, option_d, correct_answer, status)
  SELECT 'large-' || i, '10000000-0000-4000-8000-000000000025', i, 'Soal ' || i, '1', '2', '3', '4', 'a', 'accepted' FROM n;
" >/dev/null

step "web build + local fake OpenAI + wrangler dev (local D1 + R2, dev auth off)"
VITE_API_URL=/api VITE_DELIVERY_ENABLED=true pnpm --silent --filter @teacher-exam/web build:bundle >"$work/web-build.log" 2>&1
node scripts/d1-rehearsal/fake-openai.mjs "$ai_port" "$work/fake-openai.jsonl" &
ai_pid=$!
# Inspector port 0 lets the OS pick one; two rehearsals would otherwise race for 9229.
"$wrangler" dev --local --persist-to "$work/state" --ip 127.0.0.1 --port "$port" --inspector-port 0 \
  >"$work/wrangler-dev.log" 2>&1 &
dev_pid=$!
for _ in $(seq 1 90); do
  curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break
  if ! kill -0 "$dev_pid" 2>/dev/null; then cat "$work/wrangler-dev.log"; exit 1; fi
  sleep 1
done

step "journey"
REHEARSAL_ADMIN_EMAIL="$admin_email" REHEARSAL_ADMIN_PASSWORD="$admin_password" REHEARSAL_SESSION_SECRET="$session_secret" \
  REHEARSAL_GURU_EMAIL="$guru_email" REHEARSAL_GURU_PASSWORD="$guru_password" REHEARSAL_GOOGLE_EMAIL="$google_email" \
  node scripts/d1-rehearsal/journey.mjs "http://127.0.0.1:$port" "$work"

step "Postgres unchanged"
after=$(pg_checksum)
echo "postgres pg_dump sha256 after:  $after"
if [ "$before" != "$after" ]; then
  echo "Postgres changed during the rehearsal" >&2
  exit 1
fi
echo "rehearsal ok (work dir $work)"
