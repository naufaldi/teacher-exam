#!/bin/sh
# Read-only snapshot of the legacy Postgres database as JSON lines for db:import-legacy.
# One REPEATABLE READ READ ONLY transaction: a manifest of column types, every row, then row counts.
# Nothing is written to Postgres. The output holds personal data: keep it outside the repo
# (deploys run git clean) and delete it once the cutover is accepted.
set -eu

out=${1:-}
if [ -z "$out" ]; then
  echo "usage: legacy-postgres-export.sh <output.jsonl>" >&2
  exit 2
fi
if [ -e "$out" ]; then
  echo "refusing to overwrite $out" >&2
  exit 1
fi

: "${LEGACY_PSQL:=docker compose -f docker-compose.prod.yml --env-file .env.production --profile legacy exec -T db sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -At -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\"'}"

run_psql() {
  eval "$LEGACY_PSQL"
}

tables=$(printf '%s\n' "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1;" | run_psql)
if [ -z "$tables" ]; then
  echo "no tables found in the legacy public schema" >&2
  exit 1
fi

names=""
counts=""
for table in $tables; do
  case $table in
    *[!a-z0-9_]* | [!a-z_]*)
      echo "refusing unexpected table name: $table" >&2
      exit 1
      ;;
  esac
  names="${names:+$names, }'$table'"
  counts="${counts:+$counts, }'$table', (SELECT count(*) FROM \"$table\")"
done

umask 077
partial="$out.partial"
rm -f "$partial"
trap 'rm -f "$partial"' EXIT
{
  printf '%s\n' "SET TIME ZONE 'UTC';"
  printf '%s\n' "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
  printf '%s\n' "SELECT json_build_object('kind', 'manifest', 'format', 1, 'columns', (SELECT json_object_agg(table_name, cols) FROM (SELECT table_name, json_object_agg(column_name, data_type ORDER BY ordinal_position) AS cols FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ($names) GROUP BY table_name) AS s));"
  for table in $tables; do
    printf '%s\n' "SELECT json_build_object('kind', 'row', 'table', '$table', 'row', row_to_json(t)) FROM \"$table\" AS t;"
  done
  printf '%s\n' "SELECT json_build_object('kind', 'counts', 'counts', json_build_object($counts));"
  printf '%s\n' "COMMIT;"
} | run_psql > "$partial"

if ! tail -n 1 "$partial" | grep -q '"kind" : "counts"'; then
  rm -f "$partial"
  echo "export did not finish with a counts line" >&2
  exit 1
fi
mv "$partial" "$out"
trap - EXIT
echo "legacy export ok -> $out ($(wc -l < "$out") lines)"
