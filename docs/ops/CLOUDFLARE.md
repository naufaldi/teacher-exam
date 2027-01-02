# Cloudflare Workers + D1 release guide

Teacher Exam can run as one Cloudflare Worker: it serves the web build as static assets and the API under `/api/*`, stores data in D1, uploaded PDFs in R2, renders PDF exports with Browser Run, and runs queued jobs from a one-minute cron.

Nothing in this repository provisions Cloudflare resources, deploys, changes DNS, or moves live data on its own. The VPS build (Postgres, commit `ed5bf63`) keeps serving `ujian-sekolah.naufaldi.com`. Every step under **Live actions** needs Naufaldi's explicit go-ahead and runs by hand.

**Production target:** `https://ujian.naufaldi.com`, a new hostname with a **fresh** D1 database and no import from the VPS. Follow [Fresh release on ujian.naufaldi.com](#fresh-release-on-ujiannaufaldicom). The steps under **Live actions** describe the separate, unscheduled cutover that would move the old site's data.

## What is verified, and how

| Area | Result | Evidence | Real or substitute |
|---|---|---|---|
| Build | `wrangler deploy --dry-run` passes for the default, `staging` and `production` envs and lists `DB`, `FILES`, `BROWSER`, `ASSETS` | `apps/api/src/__test__/cloudflare-wrangler-config.test.ts`, CI `web` job (Worker dry-run step) | Real Wrangler bundle |
| Worker boot | The deploy bundle starts in workerd; health pings D1; auth, API and PDF upload routes answer | `apps/api/src/__test__/worker-workerd.test.ts` (Miniflare, local D1 + R2) | Real workerd, local D1/R2 |
| Missing bindings | No `DB` → every `/api/*` request returns 503 `Missing D1 binding DB…`; no `FILES` → uploads return 503 `Missing R2 binding FILES…`. Nothing falls back to a file or memory | same suite | Real workerd |
| Dev login | Compiled off in deploy bundles (`wrangler deploy` bakes `NODE_ENV=production`); setting `DEV_AUTH_ENABLED` there fails closed | same suite | Real workerd |
| D1 load | `db:d1-load` copies every row of the verified SQLite file into an empty D1, checks per-table counts and `PRAGMA foreign_key_check`, refuses a target with any populated table or with tables the source lacks, stops on a row over D1's 100,000-byte statement limit | `packages/db/src/__test__/d1-load*.test.ts` | Real local D1 via Wrangler |
| Rehearsal | Synthetic Postgres 16 at `ed5bf63` → export → import → local D1 → `wrangler dev` → super-admin bootstrap → 15-step journey → Postgres `pg_dump` unchanged. Every Wrangler call uses a disposable synthetic config in the work directory, so a developer's root `.env`/`.dev.vars` cannot enable dev login or change service targets; `with-conflicting-env.sh` repeats the journey on a disposable copy with a conflicting `.env`/`.dev.vars` | `bash scripts/d1-rehearsal/run.sh`, `bash scripts/d1-rehearsal/with-conflicting-env.sh`, CI `d1-rehearsal` job (both at once through `run-both.sh`) | Real Postgres, Wrangler, D1, R2; invented data |
| Teacher authoring | Imported exams, share page and results visible; duplicate, edit question, finalize | rehearsal | Real |
| Student delivery and grading | Schedule session, student joins, saves, submits; auto-grade gives the expected score (2 of 5 → 40) | rehearsal | Real |
| Export | DOCX and PDF (`%PDF-`) download | rehearsal | PDF uses Wrangler's local Browser Run simulator (downloads Chromium), not the hosted service |
| AI | Synchronous generation and a queued generation job (completed by the cron handler) save 5 questions | rehearsal | **Substitute**: a local fake of the OpenAI Responses API (`scripts/d1-rehearsal/fake-openai.mjs`). No paid call. Proves URL, auth header, payload and JSON schema, not model output |
| Storage and jobs | PDF upload lands in the R2 binding; ingest reaches `ready` | rehearsal, workerd suite | Local R2 |
| Super admin on D1 | Imported users start as `teacher`; `admin:bootstrap --d1-sql` (password on stdin, SQL holds only the scrypt hash) refuses an existing Google teacher's email, creates one password-only admin with one audit row, a rerun keeps the original hash, a second email is refused, a direct second `UPDATE` hits the unique index. With dev auth **off**: `/api/dev/login` is closed, a teacher's legacy password gets the generic 401, Google teacher sessions get 403 on `/api/admin/*`, admin password sign-in gives 200, the admin cannot delete themself (409), sign-out ends access (401), repeated wrong passwords get 429, and a parallel burst of 12 wrong passwords lets only the remaining allowance through (the D1 counter is a compare-and-swap) | `scripts/d1-rehearsal/admin-bootstrap.mjs`, rehearsal journey | Real local D1 and workerd; teacher sessions reuse imported Google session rows because the OAuth round trip is not reachable locally |
| Google sign-in | **Not verified.** Only the better-auth routes are mounted; the OAuth round trip needs a real client and redirect URI | — | — |

## Worker shape

- Entry: `apps/api/src/worker.ts` (`fetch` + `scheduled`). `assets.run_worker_first: ["/api/*"]`; everything else is the SPA.
- `wrangler.jsonc` aliases `playwright`, `better-sqlite3` and `@sentry/node` to stubs in `apps/api/src/worker-stubs/`: they are Node-only and stay on the VPS path. The stubs throw a clear error if anything reaches them.
- The OpenAI client (`apps/api/src/lib/effect-ai/openai-responses.ts`) calls the Responses API with `fetch`, so it runs the same on Node and Workers.
- The curriculum catalog reads the bundled corpus (`apps/api/src/curriculum/corpus-data.ts`). A test keeps it identical to `src/curriculum/md`.

## Preparation (local, no live effect)

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm effect:check && pnpm type-check
pnpm --filter @teacher-exam/db test
pnpm --filter @teacher-exam/api test            # includes the workerd suite
VITE_API_URL=/api pnpm --filter @teacher-exam/web build
pnpm exec wrangler deploy --dry-run --env staging
pnpm exec wrangler deploy --dry-run --env production
bash scripts/d1-rehearsal/run.sh                 # needs Docker; invented data only
bash scripts/d1-rehearsal/with-conflicting-env.sh  # same journey with a synthetic conflicting .env/.dev.vars
```

## Configuration

Each env has its own resources. Bindings are not inherited between Wrangler envs, so `wrangler.jsonc` repeats them.

| Binding / setting | default (local) | `staging` | `production` |
|---|---|---|---|
| Worker name | `teacher-exam` | `teacher-exam-staging` | `teacher-exam-production` |
| `DB` (D1) | `teacher-exam` | `teacher-exam-staging` | `teacher-exam-production` |
| `FILES` (R2) | `teacher-exam-files` | `teacher-exam-staging-files` | `teacher-exam-production-files` |
| `BROWSER` (Browser Run) | yes | yes | yes |
| vars | — | `NODE_ENV=production`, `AI_PROVIDER=openai` | same, plus `APP_URL=https://ujian.naufaldi.com` |
| Custom domain | — | — | `ujian.naufaldi.com` |

`database_id` is all zeros in the default and `staging` envs until those databases exist. A deploy with that placeholder fails, which is intended. The real IDs are not secrets and go into `wrangler.jsonc` in the change that prepares the deploy.

Secrets, set per env with `pnpm exec wrangler secret put <NAME> --env <env>` (never in `wrangler.jsonc` or git):

| Name | Required | Notes |
|---|---|---|
| `SESSION_SECRET` | yes | ≥ 32 characters. Fresh release: generate a new value. Legacy cutover only: reuse the VPS value so existing sessions stay valid |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | yes | add `https://<host>/api/auth/callback/google` to the OAuth client |
| `OPENAI_API_KEY` | yes with `AI_PROVIDER=openai` | `ANTHROPIC_API_KEY` / `MINIMAX_*` for the other providers |
| `APP_URL` | yes | public origin; production sets it as a plain var in `wrangler.jsonc`, staging still needs one |
| `OPENAI_BASE_URL`, `AI_MODEL`, `AI_DISCUSSION_MODEL`, `BETTER_AUTH_URL`, `AUTH_TRUSTED_ORIGINS` | optional | same meaning as on the VPS |

Never set on the Worker: `DEV_AUTH_*` (fails closed), `SENTRY_DSN` (Node SDK only), `DATABASE_URL` and `OBJECT_STORAGE_BACKEND` (ignored; the Worker always uses `DB` and `FILES`).

### Plan and limits (live prerequisites)

- **Workers Paid is required.** Workers Free allows 10 ms of CPU per request and five cron triggers per account. PDF rendering, AI parsing and grading are expected to need more CPU (not measured on a real account), and without its one-minute cron the app never ingests uploaded PDFs or removes deleted files. Check the account's plan and used cron triggers before deploying.
- Browser Run must be enabled for the account. Locally Wrangler simulates it.
- D1: one statement is capped at 100,000 bytes (the loader checks every row before writing), and the database size limit depends on the plan. Check the production export size first.

## Fresh release on ujian.naufaldi.com

No export, import, write freeze or file copy: the VPS site is not touched.

1. **Google:** add `https://ujian.naufaldi.com/api/auth/callback/google` to the OAuth client's redirect URIs and `https://ujian.naufaldi.com` to its JavaScript origins. Keep the existing entries.
2. **Schema:** `pnpm exec wrangler d1 migrations apply teacher-exam-production --env production --remote`, before the first deploy.
3. **Build:** `VITE_API_URL=/api pnpm --filter @teacher-exam/web build`.
4. **First deploy:** `pnpm exec wrangler deploy --env production --secrets-file <file>` with `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `OPENAI_API_KEY`, so the Worker never runs without them. Keep the file outside the repository and delete it afterwards. Later deploys keep the stored secrets and drop the flag. This step also attaches the domain, which creates its DNS record and certificate.
5. **Check:** `/api/health`, the landing page, and Google sign-in through to `/dashboard`.

**Rollback:** the first deploy has no earlier version to return to, so fix forward or take the site offline by removing the custom domain from the Worker. The cron keeps running until its trigger is removed too. From the second deploy on, `pnpm exec wrangler rollback --env production` returns to the previous version; D1 data stays as it is. The VPS site is independent of all of this.

## Live actions (operator, in order, each after approval)

1. **Resources:** `wrangler d1 create teacher-exam-<env>`, `wrangler r2 bucket create teacher-exam-<env>-files`. Put the D1 `database_id` in `wrangler.jsonc` and merge that change.
2. **Secrets:** `wrangler secret put …` for the table above.
3. **Schema:** `pnpm exec wrangler d1 migrations apply teacher-exam-<env> --env <env> --remote`.
4. **Staging first, with invented data only.** Never load a production export into staging: it holds sessions, OAuth tokens, student records and queued jobs, and the staging cron would run those jobs. Give staging its own secrets (a new `SESSION_SECRET`, a separate Google OAuth client or redirect URI, its own AI key or none), load the rehearsal's synthetic `verified.sqlite` (`bash scripts/d1-rehearsal/run.sh <dir>` leaves it in `<dir>`) with `db:d1-load … --env staging --remote`, deploy `--env staging`, and check on the `workers.dev` URL: Google sign-in, an exam, a share link, a PDF export, and one small generation (paid, needs approval).
5. **Freeze writes on the VPS:** `docker stop teacher-exam-api-1`. Postgres keeps running untouched.
6. **Duplicate preflight:** step 3 of `docs/ops/SQLITE-CUTOVER.md`. Any output stops the cutover; restart the VPS API.
7. **Export and import:** `scripts/legacy-postgres-export.sh` and `db:import-legacy` as in `SQLITE-CUTOVER.md` steps 4–5, run after the write freeze so the snapshot is fresh. This makes the verified SQLite file; it does not touch the running VPS database. Check `ingest_jobs` and `generation_jobs` for `queued`/`running` rows first: the production cron resumes them after deploy, and generation jobs make paid AI calls.
8. **Load D1:**
   ```bash
   pnpm --filter @teacher-exam/db db:d1-load /path/verified.sqlite --database teacher-exam-production --env production --remote
   ```
   It refuses a database that already holds rows or whose tables differ from the source, writes from a private temp file, then compares counts and foreign keys. Compare its per-table counts with the `counts` line at the end of the export.
   Then bind the super admin: the bootstrap SQL from `docs/ops/SUPER-ADMIN.md` runs after this load with `wrangler d1 execute teacher-exam-<env> --env <env> --remote --file …`.
9. **Files:** copy every `documents/<user>/<doc>/original.pdf` object the VPS holds into `teacher-exam-production-files` (or bind `FILES` to the bucket the VPS already uses when `OBJECT_STORAGE_BACKEND=r2`). Not rehearsed with real objects.
10. **Deploy:** `pnpm exec wrangler deploy --env production` after `VITE_API_URL=/api pnpm --filter @teacher-exam/web build`.
11. **Domain:** attach `ujian-sekolah.naufaldi.com` to the Worker (custom domain) and update `APP_URL`. The separate `api-ujian-sekolah` host is not needed, because the API is same-origin under `/api`.
12. **Check:** `/api/health`, Google sign-in, an existing exam, a share link, a PDF export, a student session.

## Data checks

- The export's `counts` line = `db:import-legacy` counts = `db:d1-load` counts, per table.
- `db:d1-load` ends with `d1 load ok`, after an empty `PRAGMA foreign_key_check`.
- Postgres is never written. When you compare `pg_dump` checksums, drop the `\restrict` / `\unrestrict` lines first: pg_dump 16.10+ writes a random key there on every run.

## Rollback

| Situation | Action |
|---|---|
| Any failure before step 11 | Users still reach the VPS. `docker start teacher-exam-api-1` if it was stopped. Nothing to undo in Postgres. |
| `db:d1-load` fails midway | The target D1 may hold a partial load. Delete and recreate that database, apply migrations, rerun. The SQLite file and Postgres are unchanged. |
| Worker misbehaves after the domain switch | Move the custom domain back to the VPS origin (Cloudflare DNS A record to the current origin IP; check DNS first, the docs' old IP is stale), `docker start teacher-exam-api-1`. Writes made on D1 after the switch are **not** copied back; keep them with `wrangler d1 export teacher-exam-production --remote --output …`. |
| A later migration damages D1 data | D1 Time Travel: `wrangler d1 time-travel restore teacher-exam-production --timestamp <before>`. |

## Known limitations

- D1 has no interactive transactions. `withTransaction` runs its steps one by one on the Worker.
- The PDF upload rate limiter is in memory per isolate on the Worker. Other limits persist in D1.
- Four concurrent near-limit PDF uploads in one isolate peak at about 99-129 MiB in local workerd (138-182 MiB before NAU-1637). A PDF with very many objects can still pass 128 MB, and local workerd does not enforce the limit. Watch `exceededMemory` on staging.
- Sentry and the OpenTelemetry Node SDK stay on the VPS path. The Worker relies on Cloudflare observability (enabled in `wrangler.jsonc`).
- KaTeX CSS for PDF exports falls back to a CDN `@import` on the Worker, because the Worker has no `node_modules` on disk. Math-heavy PDFs were not checked.
- The cron runs every minute and processes up to 20 file removals, three ingest and two generation jobs per run.

## Not verified (needs a real account or a person)

Resource creation, remote migrations, a remote `db:d1-load` with production-size data, hosted Browser Run, Google OAuth, a real AI generation, the custom domain, plan limits (bundle size, CPU time), cron in production, and copying existing PDF objects.
