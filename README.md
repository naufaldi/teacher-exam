# Ujian Sekolah

> AI-generated, print-ready exam sheets for Indonesian elementary-school teachers — pair-built with **Opus 4.7**, **GPT 5.5**, and **Composer 2.5**; core exam generation runs on **OpenAI GPT-6 Luna**.

[![Live](https://img.shields.io/badge/live-ujian--sekolah.naufaldi.com-0a7c3a?logo=caddy&logoColor=white)](https://ujian-sekolah.naufaldi.com)
[![API](https://img.shields.io/badge/api-api--ujian--sekolah.naufaldi.com-555)](https://api-ujian-sekolah.naufaldi.com/api/health)
[![Built with Opus 4.7](https://img.shields.io/badge/built%20with-Claude%20Opus%204.7-d97706)](https://www.anthropic.com/)
[![Built with GPT 5.5](https://img.shields.io/badge/built%20with-GPT%205.5-412991)](https://openai.com/)
[![Built with Composer 2.5](https://img.shields.io/badge/built%20with-Composer%202.5-000000)](https://cursor.com/)
[![Exam AI](https://img.shields.io/badge/exam%20AI-GPT--6%20Luna-10a37f)](https://openai.com/)
[![Stack](https://img.shields.io/badge/stack-React%2019%20·%20Effect%20HttpApi%20·%20Effect--TS-3178c6)](#stack)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Ujian Sekolah** turns one sentence ("PPKn kelas 5, sumatif tengah semester, sila ke-3, 20 soal")
into an A4-ready exam sheet — mixed item types, answer key, and a teacher-facing
*pembahasan* (explanation) for every question. One click → PDF on the photocopier.

Indonesian SD teachers spend 4–8 hours a week hand-writing exams in Word.
Ujian Sekolah compresses that into a 30-second generate + a 2-minute review.

## Screenshots

Captured during local dev verification (source: [`.agent-browser/`](.agent-browser/); committed copies in [`screenshots/`](screenshots/)).

| Landing | Review + Penjaga Kurikulum | Fast review | Preview & cetak |
|---------|----------------------------|-------------|-----------------|
| ![Landing — masuk & contoh lembar A4](screenshots/landing.png) | ![Review — konfirmasi paket & periksa kurikulum](screenshots/review.png) | ![Review — mode cepat, soal perlu review](screenshots/review-fast-mode.png) | ![Preview — soal, LJ, kunci, pembahasan](screenshots/preview.png) |

---

## Why this exists

Generic LLM chatbots produce text that *sounds* like an exam but fails on the constraints
that matter to a teacher:

- the right Kurikulum Merdeka **Capaian Pembelajaran** + **Tujuan Pembelajaran** codes,
- vocabulary appropriate for a 10-year-old reader,
- pembahasan a teacher can actually read aloud in class,
- consistent item types and weights across all 20 soal in a single sheet.

This project bakes those constraints into the prompt and the schema so what comes
out is what a guru would print, not what an LLM would freestyle.

## Features

- **Curriculum-grounded generation** — pulls from parsed Kurikulum Merdeka PDFs (per CP/TP), not free-form.
- **Mixed item types** — `mcq`, `mcq_multi`, `true_false`, `short_answer`, `essay` in one sheet, validated by Effect Schema.
- **Pembahasan for every soal** — written for a 10-year-old listener, not for an answer key.
- **Vocabulary blacklist** — academic Indonesian words that shouldn't appear in 5th–6th grade material are rejected up front.
- **A4 print preview** — same JSON drives the on-screen sheet and the PDF; what you preview is what hits the photocopier.
- **History + duplicate-as-draft** — fork last term's sheet, swap the topic, re-generate.
- **Google sign-in** — better-auth, single click, no passwords.

## Stack

| Layer        | Tech                                                                                     |
|--------------|------------------------------------------------------------------------------------------|
| Frontend     | React 19, Vite 8, TanStack Router (file-based), Tailwind v4, Radix primitives            |
| Backend      | Effect HttpApi on Node 22, Effect-TS service layers, Drizzle ORM (Postgres), better-auth |
| AI           | **OpenAI GPT-6 Luna** for core exam generate + pembahasan/validation when `AI_PROVIDER=openai`; Effect Schema structured output; also supports Anthropic Claude and MiniMax via `AI_PROVIDER` (see [`.env.example`](.env.example)) |
| Shared types | `@teacher-exam/shared` Effect Schemas — single source of truth between API and web       |
| Tooling      | pnpm 10, Turborepo, Vitest, TypeScript 6 (strict + `exactOptionalPropertyTypes`)         |
| Infra        | Single VPS, Docker Compose, Caddy reverse-proxy with auto Let's Encrypt                  |

## Monorepo layout

```
apps/
  api/              Effect HttpApi + Effect-TS layers + better-auth
  web/              React 19 SPA (TanStack Router)
packages/
  shared/           Effect Schema validation contracts (the contract between api and web)
  db/               Drizzle ORM schemas + migrations
  ui/               Radix + CVA + tailwind-merge component library
docs/
  PRD-v2-final.md   Product requirements & scope
  ops/              Deployment, infra, and incident notes
```

## Local dev

Requires **Node ≥ 22.19** and **pnpm 10.34.10**. Use the pinned pnpm version so the frozen install builds the native SQLite driver.

```bash
pnpm install
cp .env.example .env          # then fill in DATABASE_URL, GOOGLE_*, set AI_PROVIDER, and paste your AI key(s)
pnpm db:migrate
pnpm dev                      # web :5173  ·  api :3000
```

| Task              | Command            |
|-------------------|--------------------|
| Dev all           | `pnpm dev`         |
| Build all         | `pnpm build`       |
| Lint (same as CI) | `pnpm lint`        |
| Type-check        | `pnpm type-check`  |
| Test (Vitest)     | `pnpm test`        |
| New migration     | `pnpm db:generate` |
| Run migration     | `pnpm db:migrate`  |

From the repository root, run `pnpm install --frozen-lockfile` and then `pnpm lint`.
CI uses the same command. It runs ESLint without a cache or fixes, fails on any warning
or error, then runs the full `pnpm effect:check` (not just changed files).
Use `pnpm lint:fix` only when you want ESLint to edit files.

- ESLint checks JS and TypeScript across apps, packages, tests, scripts and config.
  The web app and UI package also enforce Hook call order and dependency lists.
  Apps and packages must import from `effect`, not its subpaths.
- ESLint skips dependencies, build and coverage output, local worktrees, test proof,
  Wrangler and TanStack state, the generated route tree and the embedded curriculum
  data. See [eslint.config.mjs](eslint.config.mjs) for the exact paths.
- The [Effect checker](scripts/check-effect-style.mjs) inspects API and shared `src`
  plus web `src/{lib,routes,components}` for project-specific Effect and client rules.

After pulling changes that add a new mapel (subject enum), run `pnpm db:migrate` before testing generate for that subject.

See [`apps/api/CLAUDE.md`](apps/api/CLAUDE.md) and [`apps/web/CLAUDE.md`](apps/web/CLAUDE.md)
for per-package conventions, and [`docs/ops/PRODUCTION.md`](docs/ops/PRODUCTION.md) for
the deploy reference (Caddy, Docker labels, Cloudflare DNS, env vars).

## Architecture notes

- **Effect-TS everywhere a boundary exists.** API service layers, error handling
  (`Data.TaggedError`), and validation (`Schema`) are mandatory across `apps/api`,
  `apps/web`, and `packages/shared`. No Zod, no `try/catch` inside Effect code.
- **Schema-first.** Every entity is defined as an Effect Schema in `packages/shared`,
  the type is derived (`type X = typeof XSchema.Type`), and both ends of the wire
  validate with `Schema.decodeUnknownEither`.
- **Subdomain-split deploy.** Web on `ujian-sekolah.naufaldi.com`, API on
  `api-ujian-sekolah.naufaldi.com`, single Caddy reverse-proxy reading Docker labels.
  Better-auth sits on the API host with cross-subdomain session cookies.

## Built with AI coding agents

This project was pair-built end-to-end with **Claude Code + Opus 4.7**, **GPT 5.5**, and
**Composer 2.5** in Cursor, using a mix of specialised skills (`agent-browser`,
`effect-ts-expert`, `frontend-design`, `test-driven-development`) and the `Plan`
workflow for non-trivial changes. Every frontend task ends with an `agent-browser`
loop — drive the running app, capture console errors, fix, re-drive — so "did this
actually work in the browser?" is verified, not assumed.

Originally submitted for the **Cerebral Valley · Built with Opus 4.7** hackathon;
later iteration and shipping also used **GPT 5.5** and **Composer 2.5** in Cursor.

## License

[MIT](LICENSE) © 2026 Naufaldi Rafif
