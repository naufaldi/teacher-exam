# Cloudflare deploy prep (not live)

This branch prepares Teacher Exam for Cloudflare. It does **not** deploy, and it does **not** change the current VPS/Postgres production path.

## What is ready

- App schema and Drizzle runtime use SQLite locally and D1 on the Worker.
- Local/dev/CI persist to a SQLite file (`DATABASE_URL=file:./data/teacher-exam.sqlite`).
- `wrangler.jsonc` declares a Worker, static web assets, D1 `DB`, Browser Run `BROWSER`, and a one-minute cron.
- The Worker `fetch` handler serves `/api/health`, better-auth `/api/auth/*`, and the Effect HttpApi.
- Curriculum markdown is bundled, so Worker reads do not use the Node filesystem.
- PDF export uses Cloudflare Browser Run when the `BROWSER` binding is present. Local Node still uses Playwright.
- Queued ingest/generation jobs run from the Worker `scheduled` handler instead of `setInterval`.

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

## Still limited on Cloudflare

- D1 has no interactive SQL transactions. Multi-statement writes that used `withTransaction` run sequentially.
- Worker object storage is in-memory unless a durable R2 binding is added later.
- Playwright remains the local Node PDF renderer; Cloudflare PDF needs the Browser Run binding at runtime.
- Sentry Node and OpenTelemetry Node SDK stay on the Node server path.
- Creating the real D1/R2 resources and deploying are out of scope for this branch.
