# Production Reference — teacher-exam

> **Last updated:** 2026-10-11  
> **Status:** Live ✅  
> AI agents: read this entire file before making any infrastructure changes.

---

## Live URLs

| Service | URL | Notes |
|---|---|---|
| Web SPA | https://ujian-sekolah.naufaldi.com | Cloudflare-proxied, Caddy serves `caddy:alpine` |
| API | https://api-ujian-sekolah.naufaldi.com | Cloudflare-proxied, Hono on Node 22 |
| API health | https://api-ujian-sekolah.naufaldi.com/api/health | Returns `{"status":"ok"}` |

Both are subdomains of the user's existing `naufaldi.com` Cloudflare zone (free, no domain purchase needed).

---

## Infrastructure

```
Internet
   │ (80/443 via Cloudflare proxy)
   ▼
edge-proxy-caddy  (lucaslorentz/caddy-docker-proxy:2.8-alpine)
   │  external Docker network: edge
   ├─► ujian-sekolah.naufaldi.com ──► teacher-exam-web-1 (caddy:alpine, :80, /srv)
   └─► api-ujian-sekolah.naufaldi.com ──► teacher-exam-api-1 (node:22-bookworm, :3001, +Playwright Chromium)
                                             │
                                             │ SQLite /data/teacher-exam.sqlite
                                       named volume: sqlite_data

   legacy profile only (one-time import + rollback): teacher-exam-db-1 (postgres:16-alpine) + volume db_data
```

**VPS:** `103.59.160.70`, user `naufaldi`, SSH alias `ssh vps-faldi`  
**Project path on VPS:** `~/projects/teacher-exam`  
**Compose file:** `docker-compose.prod.yml`  
**Env file:** `.env.production` (secrets, never committed)

---

## Key Architecture Decisions

### 1. Subdomain split, not path-based routing

Web and API live on separate subdomains (`ujian-sekolah` vs `api-ujian-sekolah`) rather than a single domain with `/api` path routing. This mirrors the proven `viralkan-app` pattern already on the VPS and avoids Caddy label complexity.

**Implication:** CORS and cookie configuration must account for cross-origin requests from the web origin to the API origin (both share `naufaldi.com` eTLD+1, so `SameSite=Lax` cookies work without extra config).

### 2. tsx at runtime, no tsc build step

The API Dockerfile does **not** compile TypeScript with `tsc`. It runs:
```
node --import tsx/esm src/index.ts
```
from `WORKDIR /app/apps/api`.

**Why:** The workspace packages (`@teacher-exam/db`, `@teacher-exam/shared`) declare `"main": "./src/index.ts"` (TypeScript source). A plain `tsc` build would emit JS that imports TypeScript source files, which Node cannot execute. Using `tsx` at runtime is the same mechanism as the dev server and requires zero build step.

**Critical:** `WORKDIR` must be `/app/apps/api` (not `/app`). The `--import tsx/esm` loader resolves packages from the **current working directory**. Since `tsx` is declared in `apps/api/package.json` (not the root), it lives in `apps/api/node_modules/tsx` — only reachable if CWD is inside `apps/api`.

### 3. Vite bakes VITE_API_URL at build time

`VITE_API_URL` is set via Docker build arg in `docker-compose.prod.yml`:
```yaml
args:
  VITE_API_URL: https://${API_DOMAIN}/api
```

This means the production JS bundle has the API host hardcoded. **Any domain change requires a `--build` flag** when redeploying the web container, not just a restart.

### 4. better-auth requires BETTER_AUTH_URL separate from APP_URL

| Env var | Value | Purpose |
|---|---|---|
| `APP_URL` | `https://ujian-sekolah.naufaldi.com` | Web app host — used as `trustedOrigins` in better-auth |
| `BETTER_AUTH_URL` | `https://api-ujian-sekolah.naufaldi.com` | API host — used as better-auth `baseURL` for OAuth callback URL construction |

If `BETTER_AUTH_URL` is not set separately (or defaults to `APP_URL`), Google's OAuth callback redirect goes to `api-ujian-sekolah.naufaldi.com/api/auth/callback/google` but then better-auth redirects the user back to `ujian-sekolah.naufaldi.com/dashboard` only if the post-auth `callbackURL` is absolute. See Bug #2 below.

### 5. Cloudflare proxy + Let's Encrypt: gray-cloud first

When Cloudflare proxy is **enabled (orange cloud)**, Caddy can still issue Let's Encrypt HTTP-01 certs because Cloudflare proxies `/.well-known/acme-challenge/*` to origin. However, this requires Cloudflare SSL/TLS mode to be **"Full"** or **"Full (strict)"**, not "Flexible".

**Recommended first-boot sequence:**
1. Set CF records to **DNS only (gray cloud)**
2. Start containers — Caddy issues certs unimpeded
3. Once certs are issued (`docker logs edge-proxy-caddy | grep "certificate obtained"`), re-enable **Proxied (orange cloud)** and set SSL mode to **Full (strict)**

For our deployment, certs issued successfully even with Cloudflare proxy on (CF was in "Full" mode by default on `naufaldi.com`).

---

## Feature B — PDF/DOCX export (Playwright Chromium)

The export endpoints (`GET /api/exams/:id/export`, `GET /api/public/exams/:slug/export`) render PDF via **headless Chromium** (Playwright) and DOCX via the `docx` npm package, behind `ExportService` (`apps/api/src/api/services/export-service.ts`). Chromium is launched lazily, reused across back-to-back and concurrent exports (one browser, max 2 pages at once), and closed after 60 s idle, on browser failure/disconnect, or when the API runtime disposes. Cloudflare Workers use the `BROWSER` Browser Run binding instead and never launch local Playwright.

### Base image: node:22-bookworm (glibc) — required for Playwright Chromium

The API image uses **`node:22-bookworm`** (Debian 12, glibc), **not** Alpine. Playwright's bundled Chromium build is glibc-linked and does not run on musl/Alpine — see https://playwright.dev/docs/docker ("Alpine Linux and other distributions based on the musl standard library are not supported"). On the previous `node:22-alpine` image, PDF export failed with `ExportError` ("Failed to launch Chromium browser") and the endpoint returned 500.

Chromium is installed in the Dockerfile `app` stage, before `USER node`:

```dockerfile
FROM node:22-bookworm AS base
# ... deps stage unchanged ...

FROM deps AS app
COPY . .
RUN mkdir -p /app/uploads && chown node:node /app/uploads
# Playwright's bundled Chromium is glibc-only; needs the bookworm (Debian) base.
RUN pnpm --filter @teacher-exam/api exec playwright install --with-deps chromium
USER node
WORKDIR /app/apps/api
EXPOSE 3001
CMD ["node", "--import", "tsx/esm", "src/index.ts"]
```

`--with-deps` runs `apt-get` to install libnss3, libatk1.0, libgbm, etc. The browser binary lands in `/ms-playwright` (root-writable at build, readable by `node` at runtime). No `PLAYWRIGHT_BROWSERS_PATH` override is needed. This base-image change affects the whole API image (Feature A/C too) and increased image size by ~400 MB; the VPS has ~50 GB total and the deploy workflow prunes before each pull.

### Runtime flags (compose)

The `api` service in `docker-compose.prod.yml` sets Playwright's Docker-recommended flags for Chromium stability:

```yaml
  api:
    init: true            # PID 1 = init, avoids zombie Chromium processes
    ipc: host             # Chromium needs shared memory; without this it can OOM-crash on launch
```

`init: true` and `ipc: host` are the Playwright Docker recommendations. `--cap-add=SYS_ADMIN` is only needed if the Chromium sandbox is enabled; the service launches headless without sandbox (`chromium.launch({ headless: true })`), so it is **not** required.

### Healthcheck: use `node fetch`, not `wget`

`wget` ships on Alpine but is **absent on `node:22-bookworm`**. The `api` healthcheck therefore uses Node's built-in `fetch`:

```yaml
healthcheck:
  test: ["CMD-SHELL", "node -e \"fetch('http://localhost:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""]
```

Do not reintroduce `wget` (or `curl`) in the healthcheck while the base image is bookworm — the binary won't exist and the container will report unhealthy, which stops Caddy from routing to it.

### Local dev

Chromium is installed out-of-band (not via `pnpm install`):

```bash
pnpm --filter @teacher-exam/api exec playwright install chromium
```

This downloads the macOS/Linux Chromium build to `~/Library/Caches/ms-playwright` (mac) or `~/.cache/ms-playwright` (linux). The `export-service.test.ts` PDF test launches real Chromium; if the binary is missing it fails with a clear `ExportError` matching `/chromium|playwright|browser/i` rather than faking green.

---

## Bugs Encountered and Fixed (2026-04-26 deploy session)

### Bug 1 — tsx not found at container startup

**Symptom:** `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'tsx' imported from /app/`  
**Root cause:** Dockerfile used `WORKDIR /app` (repo root), but `tsx` is a devDependency of `apps/api`, installed in `apps/api/node_modules/tsx`. `node --import tsx/esm` resolves from CWD, finding nothing at the root.  
**Fix:** Added `WORKDIR /app/apps/api` and changed CMD entry point to `src/index.ts` (relative to new WORKDIR).  
**File:** `apps/api/Dockerfile`

### Bug 2 — OAuth redirect goes to API domain instead of web domain

**Symptom:** After Google sign-in, user is redirected to `https://api-ujian-sekolah.naufaldi.com/dashboard` instead of `https://ujian-sekolah.naufaldi.com/dashboard`.
**Root cause:** The login page passed `callbackURL: '/dashboard'` (relative) to `signIn.social()`. In a subdomain-split architecture, better-auth on the API server resolves relative `callbackURL` values against its own `baseURL` (`https://api-ujian-sekolah.naufaldi.com`).
**Fix:** Changed to `callbackURL: \`${window.location.origin}/dashboard\`` — an absolute URL that always points to the web app host regardless of where the API lives.  
**File:** `apps/web/src/routes/index.tsx`

### Bug 3 — chown -R /app exhausts VPS disk

**Symptom:** Docker build fails with `chown: No space left on device` while recursively chowning `node_modules`.  
**Root cause:** `chown -R node:node /app` recurses into tens of thousands of files in `node_modules`, writing metadata changes to the overlay filesystem until the disk fills.  
**Fix:** Changed to `chown node:node /app/uploads` — only the uploads directory needs to be writable by the `node` runtime user; source files are owned by root at build time.  
**File:** `apps/api/Dockerfile`

### Bug 4 — Google sign-in blocked by CORS on auth routes

**Symptom:** Clicking "Masuk dengan Google" on `https://ujian-sekolah.naufaldi.com` fails in Chrome with `blocked by CORS policy` on `POST https://api-ujian-sekolah.naufaldi.com/api/auth/sign-in/social`.
**Root cause:** Production uses subdomain-split origins (web vs API). HttpApi routes get CORS via `createCorsLayer()`, but the bridge server forwards `/api/auth/*` directly to better-auth with no CORS wrapper. Browser `OPTIONS` preflight on auth paths returned **404** with no `Access-Control-Allow-Origin`.  
**Fix:** Added `auth-cors.ts` and wired it in `create-bridge-server.ts` — handle auth `OPTIONS` preflight and apply the same allowed-origin policy (`APP_URL` / `resolveAllowedCorsOrigins`) to all auth responses.  
**Files:** `apps/api/src/api/auth-cors.ts`, `apps/api/src/api/bridge/create-bridge-server.ts`

---

## Incident — web container never served (2026-10-11)

**Cause.** PR 259 added `encode br` to `apps/web/Caddyfile`. The production image is `caddy:alpine`, which has no brotli module, so Caddy exited and the web container never listened. `https://ujian-sekolah.naufaldi.com` answered 308 to itself. The deploy job still exited 0 because it only checked the API.

**Fix.** PR 260 removed `br`. The site has returned 200 since 16:53 WIB. Later changes keep `encode gzip zstd`.

**Prevention.** CI runs `caddy validate` with the `caddy:alpine` image named in `apps/web/Dockerfile`. After `docker compose up`, the deploy job curls `/`, `/share/smoke`, `/favicon.svg`, and the API health check from outside the VPS. Each must be 200, with at most one redirect, and the HTML must contain `id="root"`. A failure fails the job and runs `scripts/vps-rollback.sh`, which puts the previous `IMAGE_TAG` back and starts those images again. Gateway and Cloudflare origin errors (502, 525) are retried while the new container boots. A 308 loop or a page missing `id="root"` fails immediately. The web service healthcheck requests `/` and requires the same app shell, so a container that is not serving shows unhealthy.

---

## Deployment Commands

### Deploy (GitHub Actions, manual)

> **Storage:** the API runs on SQLite at `/data/teacher-exam.sqlite` (volume `sqlite_data`). The one-time move from the legacy Postgres data, plus rollback and backups, is in [`SQLITE-CUTOVER.md`](SQLITE-CUTOVER.md). Until that cutover is done, a deploy stops at migrate on purpose, because `SQLITE_REQUIRE_EXISTING=true` refuses to create an empty database.

Merging or pushing to `main` runs CI only. Deploy with **Actions → Build and Deploy → Run workflow** on `main`, typing `deploy` ([`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml); one run at a time):

1. Build and push API + web images to GHCR (tagged by commit SHA).
2. SSH to VPS → `git fetch` + `git reset --hard origin/main` (discards local edits on the deploy clone), pull images, run `db:migrate` via the **`migrate` compose profile** (one-shot API image on `sqlite_data`). Pending migrations first copy the file to `/data/teacher-exam.sqlite.pre-migrate-<time>.bak` and run in one transaction. Migrate output is not piped, so a failure ends the job here.
3. Write `IMAGE_TAG` to `.env.production` **only after migrate succeeds**, then `docker compose up -d`.
4. Smoke check from the GitHub runner (outside the VPS) for `/`, `/share/smoke`, `/favicon.svg`, and the API health URL. Then SSH runs `scripts/ai-live-smoke.sh`, which probes `http://127.0.0.1:3001/api/health/ai-live` inside `teacher-exam-api-1`. That loopback route is the only one that calls the model. Public `GET /api/health/ai` reports the configured provider, model, and whether the key is present, and does not call OpenAI. A failure rolls both images back to the previous `IMAGE_TAG` and fails the job. After the smoke passes, `scripts/vps-prune-app-images.sh` removes old `teacher-exam-api` and `teacher-exam-web` tags and keeps the running `IMAGE_TAG`, the rollback tag in `.deploy-previous-tag`, and any image a running container still uses. The job then prunes dangling images (`docker image prune -f`). It does not run `docker image prune -af`.

Routing: `edge-proxy-caddy` on the external `edge` network reads Docker labels on `api` / `web` services (`caddy` = `API_DOMAIN` / `DOMAIN`). The web container serves static assets with embedded Caddy; TLS termination is on the shared edge proxy.

PRs run [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), including a **`db-migrate` job** (empty SQLite → `pnpm db:migrate`, DB package tests including the legacy import, plus the type check and shared tests) and storage/deploy guard tests (`scripts/__test__/deploy-storage.test.mjs`).


### First-time bootstrap (VPS has no clone yet)

```bash
ssh vps-faldi
cd ~/projects
git clone https://github.com/naufaldi/teacher-exam.git
cd teacher-exam

cp .env.production.example .env.production
# Fill in all values — SESSION_SECRET, GOOGLE_*, AI keys (see env table)
chmod 600 .env.production

# Fresh install only (no legacy data): create the SQLite file once on sqlite_data.
docker compose -f docker-compose.prod.yml --env-file .env.production --profile migrate run --rm \
  -e SQLITE_REQUIRE_EXISTING=false migrate

# Start API and web
docker compose -f docker-compose.prod.yml --env-file .env.production up -d api web
```

### Run DB migrations manually (after schema changes)

```bash
ssh vps-faldi 'cd ~/projects/teacher-exam && \
  docker compose -f docker-compose.prod.yml --env-file .env.production --profile migrate run --rm migrate'
```

### Rollback

Follow the rollback table in [`SQLITE-CUTOVER.md`](SQLITE-CUTOVER.md#rollback). Rolling back across the cutover to a Postgres image needs the Postgres-era compose file and loses SQLite writes made after the cutover.

---

## Common Ops

```bash
# Container status
ssh vps-faldi 'docker compose -f ~/projects/teacher-exam/docker-compose.prod.yml --env-file ~/projects/teacher-exam/.env.production ps'

# API logs (live)
ssh vps-faldi 'docker logs -f teacher-exam-api-1'

# Caddy logs — cert issues, routing errors
ssh vps-faldi 'docker logs edge-proxy-caddy --tail=50'

# Disk usage
ssh vps-faldi 'df -h / && docker system df'

# Free up Docker build cache (if disk fills)
ssh vps-faldi 'docker image prune -af && docker builder prune -af'

# SQLite backup: online-safe copy onto the sqlite_data volume
ssh vps-faldi 'docker exec teacher-exam-api-1 node -e "const D=require(\"better-sqlite3\");new D(\"/data/teacher-exam.sqlite\",{readonly:true}).backup(\"/data/manual-\"+Date.now()+\".bak\").then(()=>console.log(\"ok\"))"'


# Probe API health internally (bypasses Cloudflare)
ssh vps-faldi 'docker exec teacher-exam-api-1 wget -qO- http://localhost:3001/api/health'
```

---

## Environment Variables Reference

| Variable | Set in | Example value | Notes |
|---|---|---|---|
| `DOMAIN` | `.env.production` | `ujian-sekolah.naufaldi.com` | Web subdomain |
| `API_DOMAIN` | `.env.production` | `api-ujian-sekolah.naufaldi.com` | API subdomain |
| `DATABASE_URL` | docker-compose (pinned) | `file:/data/teacher-exam.sqlite` | SQLite on volume `sqlite_data`. A value in `.env.production` is ignored. A `scheme://` URL stops startup. |
| `SQLITE_REQUIRE_EXISTING` | docker-compose (pinned) | `true` | Migrate/API refuse a missing DB file instead of creating an empty one |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `.env.production` | `school_exam` | Legacy `db` service (`legacy` profile) for import/rollback only |
| `SESSION_SECRET` | `.env.production` | 64-char hex | `openssl rand -hex 32` |
| `APP_URL` | docker-compose (from DOMAIN) | `https://ujian-sekolah.naufaldi.com` | better-auth `trustedOrigins` |
| `BETTER_AUTH_URL` | docker-compose (from API_DOMAIN) | `https://api-ujian-sekolah.naufaldi.com` | better-auth `baseURL` — must be the **API** host |
| `GOOGLE_CLIENT_ID` | `.env.production` | (secret) | |
| `GOOGLE_CLIENT_SECRET` | `.env.production` | (secret) | |
| `AI_PROVIDER` | `.env.production` | `openai` \| `anthropic` \| `minimax` | Default `openai` if unset. A missing key for that provider stops the API at startup. |
| `ANTHROPIC_API_KEY` | `.env.production` | (secret) | Required when `AI_PROVIDER=anthropic`; keep it set even with `AI_PROVIDER=minimax` if you want PDF generation to continue working |
| `MINIMAX_API_KEY` | `.env.production` | (secret) | Required when `AI_PROVIDER=minimax` |
| `MINIMAX_ANTHROPIC_BASE_URL` | `.env.production` | `https://api.minimax.io/anthropic` | MiniMax API root for Anthropic-compatible requests |
| `OPENAI_API_KEY` | `.env.production` | (secret) | Required when `AI_PROVIDER=openai` |
| `OPENAI_BASE_URL` | `.env.production` | `https://api.openai.com/v1` | OpenAI API root (optional proxy/Azure) |
| `AI_MODEL` | `.env.production` | provider-specific | OpenAI default `gpt-6-luna`. MiniMax default `MiniMax-M2.7` when that provider is selected. |
| `AI_DISCUSSION_MODEL` | `.env.production` | provider-specific | Discussion/pembahasan + curriculum validation override |
| `VITE_API_URL` | docker-compose build arg | `https://api-ujian-sekolah.naufaldi.com/api` | Baked into JS bundle at build time; changes require `--build web` |
| `VITE_DELIVERY_ENABLED` | GitHub repo variable → web build arg | unset (off) | Online exam delivery UI. Baked in at build time; only the exact value `true` turns it on. See [Online exam delivery flag](#online-exam-delivery-flag). |

### OpenAI data retention

Every Responses API request to `api.openai.com` sends `store: false`, including the live health probe. The app never reads a stored response back. This is not zero retention. [OpenAI's data controls](https://developers.openai.com/api/docs/guides/your-data) treat these separately:

| Data | Effect of `store: false` |
|---|---|
| Stored responses (kept at least 30 days by default) | Not saved for new requests. Responses stored earlier are not deleted. |
| Abuse monitoring logs, which may include prompts and outputs (up to 30 days, longer if law or safety requires) | No change. Reducing them needs OpenAI approval for Modified Abuse Monitoring or Zero Data Retention. |
| Prompt cache (up to 24 hours) | No change. |

A custom `OPENAI_BASE_URL` does not receive the setting, because the provider may not support it. Retention there follows that provider's policy. Question images use the Images API, which has no such setting.

### Permanent deletion

When a teacher or the super admin deletes a PDF or a teacher account, one database write erases the extracted text and chunks and adds each stored file to `file_deletions`. There is no recovery. The background worker removes the files (every 2 seconds on the VPS, every minute on Workers) and drops a row once its file is gone. A failed or interrupted removal is retried after 1 minute, then at doubling intervals up to about 4 hours, until it succeeds. Logs show counts only.

- `SELECT count(*), max(attempts) FROM file_deletions;` shows what is waiting. A high `attempts` means storage has been failing for a while.
- Each upload also holds a row while its file is being stored, due after one hour, so an abandoned upload is cleaned up.
- PDFs and accounts deleted before this feature shipped are not cleaned up.
- Database backups and D1 Time Travel keep earlier copies until they expire.
- `file_deletions` comes from migration `0006`, which must be applied before the code runs: uploads and deletes fail without it.

---

## Online exam delivery flag

The teacher screens for online exams (**Ujian online**, real results in **Koreksi**, **Analitik**, and the dashboard links to them) sit behind `VITE_DELIVERY_ENABLED`. Vite bakes it into the web bundle when the image is built (`apps/web/src/lib/feature-flags.ts`), so it is not a runtime setting and changing it in `.env.production` does nothing.

The release path passes it like this: repository variable `VITE_DELIVERY_ENABLED` → `.github/workflows/deploy.yml` build arg → `ARG`/`ENV` in `apps/web/Dockerfile` → `pnpm --filter @teacher-exam/web build`. While the variable is unset or holds anything other than `true`, every release build ships with delivery off. CI sets it to `true` for tests only (`.github/workflows/ci.yml`); that does not reach a release image.

To turn it on for a release, once the owner decides to roll it out:

1. GitHub → **Settings → Secrets and variables → Actions → Variables** → add `VITE_DELIVERY_ENABLED` = `true`.
2. Run **Actions → Build and Deploy → Run workflow** on `main` and type `deploy`. The web image has to be rebuilt; restarting the container is not enough.
3. Check that **Ujian online** appears on an exam card on the dashboard.

To turn it off, delete the variable (or set it to `false`) and run the deploy again. The API delivery routes are available either way; the flag only hides or shows the web UI.

## Google OAuth Setup

In [Google Cloud Console](https://console.cloud.google.com) → APIs & Services → Credentials → OAuth 2.0 Client:

**Authorized redirect URIs** (both required):
```
http://localhost:3000/api/auth/callback/google     ← local dev
https://api-ujian-sekolah.naufaldi.com/api/auth/callback/google  ← production
```

Note: the redirect URI points to the **API** subdomain, not the web subdomain.

---

## Verification Checklist (run after every deploy)

```bash
# 1. Containers healthy
ssh vps-faldi 'docker compose -f ~/projects/teacher-exam/docker-compose.prod.yml --env-file ~/projects/teacher-exam/.env.production ps'
# Expected: db healthy, api healthy, web healthy

# 2. API health (public, via Cloudflare)
curl -sf https://api-ujian-sekolah.naufaldi.com/api/health
# Expected: {"status":"ok","service":"teacher-exam-api","timestamp":"..."}

# 3. SPA loads (public, via Cloudflare)
curl -sIL https://ujian-sekolah.naufaldi.com | head -5
# Expected: HTTP/2 200, content-type: text/html

# 4. Vite bundle baked with correct API domain (after web rebuild)
ssh vps-faldi 'docker exec teacher-exam-web-1 sh -c "grep -ro api-ujian-sekolah.naufaldi.com /srv/assets/ | head -1"'
# Expected: /srv/assets/index-*.js:api-ujian-sekolah.naufaldi.com

# 5. Manual: open https://ujian-sekolah.naufaldi.com in browser
#    Sign in with Google → should land on /dashboard (not on the API domain)
#    Check DevTools Network → XHR to api-ujian-sekolah.naufaldi.com should carry cookies
```

---

## Known Limitations / Deferred Work

| Item | Status | Notes |
|---|---|---|
| Automated deploys (GitHub Actions) | Live | `deploy.yml` on push to `main`; manual `git pull + up` remains a fallback |
| File uploads (PDF pembahasan) | Working | Stored in `uploads_data` named volume; not backed up |
| Database backups | Deferred | Manual `pg_dump` only; no cron |
| Staging environment | Deferred | Single prod only |
| Multi-instance / rolling restart | Deferred | One container per service; fine for current load |
| R2/S3 for uploads | Deferred | Move if uploads volume grows large |

---

## Gotchas for Future AI Agents

1. **Never `chown -R /app`** in the Dockerfile — recurses into `node_modules` and fills disk. Only chown specific writable dirs (`/app/uploads`).

2. **WORKDIR must be `/app/apps/api`** when running `node --import tsx/esm`. pnpm does not hoist `tsx` to the root `node_modules`; it lives only in `apps/api/node_modules`.

3. **`VITE_API_URL` is a build-time arg**, not a runtime env var. Changing the API domain requires `docker compose up --build web`, not just `up -d`.

4. **`callbackURL` in `signIn.social()` must be absolute**. A relative path like `/dashboard` is resolved by better-auth against its own `baseURL` (the API host), not the web host. Use `window.location.origin + '/dashboard'`.

5. **`BETTER_AUTH_URL` ≠ `APP_URL`** in subdomain-split deployments. `BETTER_AUTH_URL` is the API's own public URL (for OAuth callback construction); `APP_URL` is the web app's URL (for CORS/trustedOrigins).

6. **Docker disk on VPS can fill during image pull** (49 GB total; `node_modules` layers are large). Symptom: `failed to register layer: no space left on device`. Each successful deploy removes old app image tags and keeps the running image and the rollback image (`scripts/vps-prune-app-images.sh`), then prunes dangling images (`docker image prune -f`). A failed GHCR pull logs in again and retries up to 3 times. Manual emergency when the disk is full: `ssh vps-faldi 'docker image prune -af && docker builder prune -af && df -h /'`.

7. **Caddy docker-proxy reloads on every container event**. In-flight ACME cert requests get cancelled on reload — the `context canceled` errors in Caddy logs during startup are expected and Caddy retries automatically.

8. **The `upstream` (singular) error in Caddy logs** is from another app already on the VPS with an old-style label. It is not a teacher-exam issue and can be ignored.

9. **`IMAGE_TAG` vs running containers after a failed deploy.** If migrate fails, `.env.production` must not advance `IMAGE_TAG` ahead of the containers still running an older image (deploy workflow only persists `IMAGE_TAG` after migrate succeeds). Manual migrate: `IMAGE_TAG=<sha> docker compose ... --profile migrate run --rm migrate`, then update `.env.production` and `up -d`.

10. **Do not leave local edits on the VPS git clone.** Patching files under `~/projects/teacher-exam` (e.g. SCP a fixed migration) makes `git pull` fail on the next deploy. Deploy uses `git reset --hard origin/main`. For one-off DB fixes, use `docker compose ... run migrate` with a volume mount or fix via a merged PR — not uncommitted files on the server.

11. **PDF export needs glibc Chromium (not Alpine).** The API image runs `node:22-bookworm` + `playwright install --with-deps chromium` so `exportExamPdf` works in production; DOCX works everywhere (pure JS). On `node:22-alpine` (musl), Playwright's Chromium does not launch and the endpoint returns 500. See the "Feature B — PDF/DOCX export" section. The `api` compose service sets `init: true` + `ipc: host` for Chromium stability.

12. **The `api` healthcheck uses `node fetch`, not `wget`.** `wget` is present on Alpine but absent on `node:22-bookworm`. The healthcheck runs `node -e "fetch('http://localhost:3001/api/health')..."`. Do not switch it back to `wget`/`curl` while the base image is bookworm, or the container reports unhealthy and Caddy stops routing to it.

13. **Do not add `encode br` while the web image is stock `caddy:alpine`.** That image has no brotli module. Caddy exits, the site 308-loops, and a deploy that only curls the API still looks successful. `sh scripts/validate-caddyfile.sh` uses the Dockerfile's runtime image. The web healthcheck and the post-deploy smoke both require `id="root"` on `/`.
