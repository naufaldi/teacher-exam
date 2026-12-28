# SQLite cutover and rollback runbook

The API runs only on SQLite. The VPS still holds the live data in the legacy `postgres:16` container (`db_data` volume). This runbook moves that data into a SQLite file on the `sqlite_data` volume without changing or deleting the Postgres data, so you can roll back.

Nothing here runs automatically. Merging to `main` runs CI only. A deploy happens only when someone runs **Build and Deploy** by hand from `main` and types `deploy`.

## What protects the data

| Guard | Where | Effect |
|---|---|---|
| Manual deploy only | `.github/workflows/deploy.yml` (`workflow_dispatch` with typed `confirm`, `deploy-production` concurrency) | A merge can't replace containers or run migrations. |
| No empty production database | `SQLITE_REQUIRE_EXISTING=true` on `api` and `migrate` in `docker-compose.prod.yml` | If `/data/teacher-exam.sqlite` is missing, migrate and API startup fail. Nothing serves a new empty database. |
| No network URLs | `packages/db/src/sqlite-path.ts` | `postgresql://…` or any `scheme://` value for `DATABASE_URL` stops startup with a clear error. |
| Migration failure stops the deploy | deploy script runs migrate without a pipe and checks its exit code | `IMAGE_TAG` and the running containers stay as they were. |
| Backup before schema change | `applySqliteMigrations` | Pending migrations first copy the file to `/data/teacher-exam.sqlite.pre-migrate-<time>.bak`. Migrations run in one transaction. |
| Import never overwrites | `db:import-legacy` | Writes a staging file, checks per-table counts against the export snapshot, `foreign_key_check` and `integrity_check`, then links it into place only if no target exists. |
| Postgres stays read-only | `scripts/legacy-postgres-export.sh` | One `REPEATABLE READ READ ONLY` transaction. The `db` service and `db_data` volume stay, under the `legacy` profile. |

## Target assumptions (not verified from this repo)

- The VPS layout matches `docs/ops/PRODUCTION.md`: clone at `~/projects/teacher-exam`, compose project `teacher-exam`, legacy container `teacher-exam-db-1` with volume `teacher-exam_db_data`.
- Production Postgres is at schema migration `0022_add_semester` (the last Postgres migration, 612e763). The import refuses tables or columns that SQLite can't hold, so a different schema stops the import instead of losing data.
- `.env.production` still has `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`. Its `DATABASE_URL` is ignored now, because compose pins the SQLite path.
- The VPS has room for the export file plus about two copies of the database.
- External dependencies this repo can't check: SSH from GitHub Actions to the VPS (the last two main deploys failed at the SSH handshake), GHCR pulls, R2 uploads, Google OAuth, and the AI provider.

## Cutover (operator, on the VPS)

Run each step by hand and check its output before going on. Times are short for a small database. The API is down from step 2 to step 7 (or until step 3 stops the cutover).

```bash
cd ~/projects/teacher-exam
git fetch origin main && git checkout -B main origin/main   # the commit that contains this runbook
export COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env.production"
export LEGACY_EXPORT_DIR=~/projects/teacher-exam-legacy-export   # outside the repo; deploys run git clean
mkdir -p "$LEGACY_EXPORT_DIR" && chmod 700 "$LEGACY_EXPORT_DIR"
```

1. **Record the current state.** Write down `grep IMAGE_TAG .env.production` (this is the Postgres image you'd roll back to) and take a full dump:
   ```bash
   mkdir -p ~/backups && chmod 700 ~/backups
   (umask 077; $COMPOSE --profile legacy exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > ~/backups/teacher-exam_pre-sqlite_$(date +%Y%m%d%H%M).sql)
   ```
2. **Stop writes.** `docker stop teacher-exam-api-1`. Postgres keeps running.
3. **Check for duplicate results (stop on any row).** SQLite allows one result per student session, and migration `0001_session_results_unique_student` adds that rule as a unique index. Postgres never had it. Run the check after writes stop, so no new rows can arrive:
   ```bash
   $COMPOSE --profile legacy exec -T db sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB" -At -c "SELECT session_student_id, count(*) FROM session_results GROUP BY 1 HAVING count(*) > 1"'
   ```
   - **No output:** go on to step 4.
   - **Any output: STOP the cutover here.** Each line is a student session with more than one result (`<session_student_id>|<count>`). Restart the old API with `docker start teacher-exam-api-1` and save the output for the owner. Don't delete, merge, or edit any row, in Postgres or in the export. Someone who can tell which result is correct for each student must decide that, and then the cutover starts again from step 1.

   The later steps never remove duplicates either. The import (step 5) stops with `session_results has more than one result for session student <id>` and leaves no database file. Migration `0001` on an existing SQLite file fails with `UNIQUE constraint failed`, rolls back, and leaves every row as it was.

   Then check classroom codes the same way. Migration `0004_session_code_unique_and_query_indexes` makes each `session_code` unique, so two sessions can no longer share the code a student types:
   ```bash
   $COMPOSE --profile legacy exec -T db sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB" -At -c "SELECT session_code, count(*), string_agg(id::text, \",\") FROM exam_sessions GROUP BY 1 HAVING count(*) > 1"'
   ```
   Any output means STOP, as above (`<code>|<count>|<session ids>`): the owner decides which session keeps the code. The import (step 5) builds the schema first, so it stops on the second session with `UNIQUE constraint failed: exam_sessions.session_code` and leaves no database file. Migrate on an existing SQLite file fails with the same error, rolls back the whole migration and leaves every session as it was. On SQLite or D1 the same check is `SELECT session_code, count(*) AS n, group_concat(id) AS ids FROM exam_sessions GROUP BY session_code HAVING n > 1`.
4. **Export.** `sh scripts/legacy-postgres-export.sh "$LEGACY_EXPORT_DIR/legacy-export.jsonl"`. It ends with `legacy export ok`, refuses to overwrite an existing file, and creates the file with mode 600.
5. **Pull the new image** (built by a manual run, or `docker pull ghcr.io/naufaldi/teacher-exam/teacher-exam-api:<sha>`), then import:
   ```bash
   IMAGE_TAG=<sha> $COMPOSE --profile legacy run --rm -T legacy-import < "$LEGACY_EXPORT_DIR/legacy-export.jsonl"
   ```
   The export goes in on stdin, so the file can stay mode 600 and owned by you.
   It prints a row count for each table, then `legacy import ok -> /data/teacher-exam.sqlite`. Check those counts against the `counts` line at the end of the export file. If anything fails, no database file is left behind.
6. **Check the schema.** `IMAGE_TAG=<sha> $COMPOSE --profile migrate run --rm migrate` prints `sqlite migrate ok`.
7. **Start the new version.** Persist `IMAGE_TAG=<sha>` in `.env.production`, then run `$COMPOSE up -d api web`. Do **not** write the Postgres-era tag to `.deploy-previous-tag`: `scripts/vps-rollback.sh` would start that image under the SQLite compose file. Rolling back across the cutover is the manual row below. Check `/api/health`, sign in, open one existing exam and one share link.
8. Keep Postgres, `db_data`, the dump and the export until the cutover is accepted. After that, delete the export, because it contains personal data.

From then on, deploy with **Actions → Build and Deploy → Run workflow** on `main` and type `deploy`.

## Rollback

| Situation | Action |
|---|---|
| Import or migrate failed (steps 4–6) | Postgres is unchanged. Run **Set the SQLite file aside** below; if the import failed it finds no file and does nothing. Then `docker start teacher-exam-api-1` brings back the Postgres API. Remove the stale export and repeat from step 3. A duplicate-result failure means step 3 was skipped: stop and follow step 3, without removing rows. |
| New SQLite version misbehaves right after cutover | Stop it with `$COMPOSE stop api web`, then run **Set the SQLite file aside**. Then `git checkout <previous main sha>` (the compose file that still points at Postgres), set `IMAGE_TAG=<old tag>` and run `$COMPOSE up -d`. Postgres has the data as it was at step 2. Anything written to SQLite after the cutover is **not** copied back; it stays in the aside file. |
| A later SQLite deploy fails smoke | The workflow runs `scripts/vps-rollback.sh`, which restores the previous image tag on the same SQLite file. |
| A later migration damaged data | Stop `api`, copy the newest `/data/teacher-exam.sqlite.pre-migrate-*.bak` over `/data/teacher-exam.sqlite` inside a one-off container on `sqlite_data`, then start the previous image tag. |

### Set the SQLite file aside (required on every rollback to Postgres)

`SQLITE_REQUIRE_EXISTING` only checks that the file exists. If a stale `/data/teacher-exam.sqlite` stays on the volume after you go back to Postgres, a later **Build and Deploy** passes migrate and serves that old snapshot. Every Postgres write made after the rollback would then be missing from the app. Renaming the file keeps it and restores the guard, and a fresh cutover can import again.

```bash
docker volume inspect teacher-exam_sqlite_data >/dev/null && \
docker run --rm -v teacher-exam_sqlite_data:/data alpine sh -c '
  stamp=$(date +%Y%m%d%H%M%S)
  for f in /data/teacher-exam.sqlite /data/teacher-exam.sqlite-journal /data/teacher-exam.sqlite-wal /data/teacher-exam.sqlite-shm; do
    [ -e "$f" ] && mv "$f" "$f.aborted-$stamp"
  done
  ls -l /data'
```

The listing must not show `teacher-exam.sqlite` itself any more.

Never run `docker compose down -v`, `docker volume rm`, or `--remove-orphans` on this project. They delete `sqlite_data` or `db_data`.

## Local rehearsal (synthetic data only)

What was exercised on a scratch machine with invented rows (two teachers, public and private exams, a class, an online session, a student submission and result, auth rows, JSON and array columns):

- The real Postgres 16 schema, rebuilt from the legacy migrations, was exported with `legacy-postgres-export.sh` and imported. Every table count matched, and timestamps matched Postgres epoch milliseconds.
- The prod compose file with a locally built API image:
  - `migrate` failed on an empty volume, which is the guard for a deploy run before cutover.
  - `legacy-import` created the file, and `migrate` then passed.
  - The API served the synthetic public exam both before and after the container was replaced.
  - A `pg_dump` checksum showed Postgres unchanged.
- A container given a `postgresql://` URL exited with the SQLite path error.

Not rehearsed: SSH, GHCR, the real VPS, starting the old Postgres image again, and data sizes beyond the fixtures.
