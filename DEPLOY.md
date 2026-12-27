# Deployment — teacher-exam

> Full operational reference (architecture decisions, gotchas, bug history) → `docs/ops/PRODUCTION.md`

## Live URLs

| | URL |
|---|---|
| Web | https://ujian-sekolah.naufaldi.com |
| API | https://api-ujian-sekolah.naufaldi.com |
| API health | https://api-ujian-sekolah.naufaldi.com/api/health |

## Architecture

```
ujian-sekolah.naufaldi.com       → web container  (caddy:alpine, Vite SPA)
api-ujian-sekolah.naufaldi.com   → api container  (node:22-bookworm + tsx, Effect HttpApi)
                                   │ SQLite file /data/teacher-exam.sqlite
                                   ▼ named volume sqlite_data
legacy (profile `legacy`, import/rollback only): db container (postgres:16-alpine) + volume db_data
```

Both subdomains are under the user's existing `naufaldi.com` Cloudflare zone.
Reverse proxy: `edge-proxy-caddy` (shared, already running on VPS).

## One-Time Setup

### 1. DNS (already done ✅)

`ujian-sekolah` and `api-ujian-sekolah` A records → `103.59.160.70` on Cloudflare.

### 2. Google OAuth

In [Google Cloud Console](https://console.cloud.google.com) → OAuth 2.0 Client → Authorized redirect URIs:

```
http://localhost:3000/api/auth/callback/google
https://api-ujian-sekolah.naufaldi.com/api/auth/callback/google
```

### 3. VPS Bootstrap

```bash
ssh vps-faldi
cd ~/projects
git clone https://github.com/naufaldi/teacher-exam.git
cd teacher-exam

cp .env.production.example .env.production
# Fill in all secrets — see docs/ops/PRODUCTION.md for variable reference
chmod 600 .env.production

# Fresh install with no legacy data: create the SQLite file once on the sqlite_data volume.
# (Production with existing Postgres data: follow docs/ops/SQLITE-CUTOVER.md instead.)
docker compose -f docker-compose.prod.yml --env-file .env.production --profile migrate run --rm \
  -e SQLITE_REQUIRE_EXISTING=false migrate

# Start API and web
docker compose -f docker-compose.prod.yml --env-file .env.production up -d api web
```

---

## Deploy / Update

Merging to `main` does **not** deploy. Run **Actions → Build and Deploy → Run workflow** on `main` and type `deploy`. The workflow builds images, runs `migrate` (backup first when migrations are pending; a failure leaves the running version and `IMAGE_TAG` untouched), switches, smoke-tests and rolls back on failure.

Until the one-time SQLite cutover is done (`docs/ops/SQLITE-CUTOVER.md`), the deploy stops at migrate on purpose.

---

## Rollback

See the rollback table in `docs/ops/SQLITE-CUTOVER.md`. A rollback to a Postgres-era image also needs the Postgres-era compose file (`git checkout <sha>`), and it loses writes made after the cutover.

---

## Common Ops

```bash
# Container status
ssh vps-faldi 'docker compose -f ~/projects/teacher-exam/docker-compose.prod.yml --env-file ~/projects/teacher-exam/.env.production ps'

# API logs
ssh vps-faldi 'docker logs -f teacher-exam-api-1'

# Caddy logs (SSL / routing issues)
ssh vps-faldi 'docker logs edge-proxy-caddy --tail=100'

# Free Docker disk (run before rebuild if disk < 5 GB free)
ssh vps-faldi 'docker image prune -af && docker builder prune -af'

# SQLite backup (online-safe copy onto the volume, then to the host)
ssh vps-faldi 'docker exec teacher-exam-api-1 node -e "const D=require(\"better-sqlite3\");new D(\"/data/teacher-exam.sqlite\",{readonly:true}).backup(\"/data/manual-\"+Date.now()+\".bak\").then(()=>console.log(\"ok\"))"'

```

---

## Verify Checklist

```bash
curl -sf https://api-ujian-sekolah.naufaldi.com/api/health   # → {"status":"ok"}
curl -sIL https://ujian-sekolah.naufaldi.com | head -5       # → HTTP/2 200 text/html
```

Manual: open `https://ujian-sekolah.naufaldi.com` → Sign in with Google → land on `/dashboard` (not on the API domain).

---

## Environment Variables

See `docs/ops/PRODUCTION.md` for the full reference table.  
See `.env.production.example` for the template.
