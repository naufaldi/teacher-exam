# @teacher-exam/api — Effect HttpApi Server

## Required Skills

Before implementing or refactoring backend code, **read the matching skill file IMMEDIATELY** (do not just mention it). Skills live under `~/.agents/skills/<name>/SKILL.md`.

| When you are about to... | Read first |
|---|---|
| Write/refactor any Effect-TS service, Layer, Schema, or tagged error | `effect-ts-expert` |
| Write or modify tests | `test-driven-development` |
| Debug a failing test, runtime error, or unexpected behavior | `systematic-debugging` |

## Project Structure

```
src/
  index.ts              # bridge server: better-auth + HttpApi toWebHandler
  api/
    definition.ts       # HttpApi.make + groups + /api prefix
    server.ts           # Layer composition
    groups/             # endpoint definitions
    handlers/           # HttpApiBuilder.group implementations, including single-group queries
    lib/                # route-kit.ts and plain functions shared by handlers
    middleware/         # Authorization + rate-limit HttpApiMiddleware
    services/           # DbClient + AiClient tags
    bridge/             # Node http bridge + routing
  errors/               # Data.TaggedError for services
  api/errors/http.ts    # Schema.TaggedError for HTTP responses
  lib/                  # auth, AI, prompts, utilities
```

## HttpApi Handler Pattern

Define endpoints in `api/groups/`, implement in `api/handlers/`:

```ts
export const HealthLive = HttpApiBuilder.group(TeacherExamApi, 'health', (handlers) =>
  handlers.handle('getHealth', () =>
    Effect.succeed({ status: 'ok', service: 'teacher-exam-api', timestamp: new Date().toISOString() }),
  ),
)
```

Protected groups attach middleware in the group definition:

```ts
HttpApiGroup.make('me').middleware(Authorization).middleware(GlobalRateLimit)
```

Database-backed handlers read `db` and `userId` from `userContext` and use `findOne` and `writeOne` from `api/lib/route-kit.ts`. Owned exams and questions come from `requireOwnedExam` and `requireOwnedQuestion` in `lib/exams-query.ts`. Declare errors shared by a group's endpoints once on the group and fail with the helpers in `api/handlers/http-errors.ts`.

## Auth Middleware

`Authorization` in `src/api/middleware/auth.ts` validates sessions via better-auth and provides `CurrentUser`:

```ts
const { userId } = yield* CurrentUser
```

## Testing

Route tests run over HTTP on a real SQLite database through `src/__test__/sqlite-test-app.ts`:

```ts
import { fakeAi } from '../../__test__/fake-exam-ai'
import { createTestApp } from '../../__test__/sqlite-test-app'

const app = createTestApp({ aiService: fakeAi() })
const exam = app.seed.exam()
const res = await app.get(`/exams/${exam.id}`)
expect(res.status).toBe(200)
```

Keep one suite per route family in `src/routes/__test__/`. See `docs/qa/testing-strategy.md`.

## Effect Rules (API)

Inherits the root **Effect-TS Code Style (Mandatory)** rules. API-specific additions:

1. **MUST** follow the root Effect-TS Code Style rules.
2. **MUST NOT** use tacit style or `flow`.
3. **MUST** use `DbClient` from `api/services/db.ts` for all Drizzle access; map queries with `runDb()` in `api/lib/db-effect.ts` (maps `SqlError` → `ApiDatabaseError`). Use `SqlClient.withTransaction` for transactions — not `db.transaction()`.
4. **MUST** register service tags that have alternative implementations or cross an I/O boundary in [`layers/AppLayer.ts`](apps/api/src/layers/AppLayer.ts) Layer composition (`AppConfig`, `AuthService`, `CurriculumService`, `DbClient`, `AiClient`, optional OpenTelemetry).
