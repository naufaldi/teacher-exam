# Cloudflare deploy prep (not live)

This branch prepares Teacher Exam for Cloudflare. It does **not** deploy, and it does **not** change the current VPS/Postgres production path.

## What is ready

- App schema and Drizzle runtime use SQLite instead of Postgres.
- Local/dev/CI persist to a SQLite file (`DATABASE_URL=file:./data/teacher-exam.sqlite`).
- `wrangler.jsonc` declares a Worker, static web assets, and a D1 binding named `DB`.
- D1 migrations reuse `packages/db/src/migrations`.

## Local SQLite

```bash
# .env
DATABASE_URL=file:./data/teacher-exam.sqlite

pnpm db:migrate
pnpm db:seed:dev
pnpm dev
```

## Cloudflare commands (do not run deploy from this task)

```bash
pnpm --filter @teacher-exam/web build
pnpm exec wrangler d1 migrations apply teacher-exam --local
pnpm exec wrangler dev
```

Replace the placeholder `database_id` in `wrangler.jsonc` after `wrangler d1 create teacher-exam`. Do not put secrets in wrangler config; use Wrangler secrets.

## Still required before a real Cloudflare cutover

- Port the Effect HttpApi Node server, better-auth cookies, and session bootstrap onto the Worker `fetch` handler.
- Replace Playwright Chromium PDF export with a Worker-compatible renderer.
- Move curriculum filesystem reads and background poll workers off Node process APIs.
- Point production traffic at Workers/D1 only after those runtime gaps are closed.
