# Testing strategy

Tests check behavior a user or API caller can observe. A failing test should mean that something broke for them.

## What to write

| Kind of change | Test |
|---|---|
| API endpoint | HTTP scenario on the SQLite harness in `apps/api/src/__test__/sqlite-test-app.ts` |
| Page or flow | Rendered page with user interaction, one main suite per page |
| Input validation | One `it.each` table of rejected and accepted inputs |
| Logic with many edge cases (grading, deadlines, parsing, diagrams, rate limits) | Unit tests |
| The main teacher journey | Browser suite in `apps/web/e2e/` |
| Bug fix | Regression assertion, folded into the feature suite when one exists |

Add to the feature's existing suite before creating a new file. `docs/qa/behavior-suite.md` maps features to suites.

## What to leave out

- Tests that grep source text or configuration for a string.
- One test per schema field, enum literal or database column. Test custom validation, transforms, limits and constraints.
- Tests for thin wrappers, getters and presentational components that a page suite already exercises.
- Exact prompt wording. Assert the facts the prompt must carry.
- Mocked Drizzle chains. They depend on query order and cannot prove ownership filtering.

## API harness

`createTestApp()` starts the API on a fresh migrated SQLite database with the users `teacher` and `other`, and cleans up after the test.

```ts
import { expect, it } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"

it("hides another teacher's class", async () => {
  const app = createTestApp()
  const { id } = app.seed.class({ userId: "other" })
  expect((await app.del(`/classes/${id}`)).status).toBe(404)
  expect(app.rows("SELECT id FROM classes")).toHaveLength(1)
})
```

- `app.get`, `post`, `patch`, `del` and `call` return `{ status, body, headers }`. Paths are relative to `/api`.
- Pass `{ as: "other" }` to act as another user or `{ as: null }` for an anonymous caller.
- `app.seed` builds users, a super admin, exams, questions, templates, PDF uploads, generation jobs, classes, students, sessions, attempts and results. `app.insert(table, values)` covers other tables.
- `createTestApp({ driver: "d1" })` uses the D1 client and records statements in `app.prepared` and round trips in `app.roundTrips`.
- `fakeAi(overrides)` in `apps/api/src/__test__/fake-exam-ai.ts` is a working AI fake. Pass it as `createTestApp({ aiService: fakeAi() })`.
- `app.run(effect)` runs an Effect against the same database.

Every ownership test seeds a second teacher's row and asserts that it stays hidden and unchanged.

## Web harness

`renderRoute` in `apps/web/src/__test__/render-route.tsx` renders a route in a real memory router and answers `fetch` from a table.

```tsx
import { click, renderRoute } from "../../__test__/render-route"

const view = await renderRoute(Route, "/kelas", {
  "GET /api/classes": [],
  "POST /api/classes": ({ body }) => ({ id: "cls-1", ...body })
})
await click("Simpan")
expect(view.sent("POST /api/classes")).toHaveLength(1)
```

- Replies are JSON values, `Response` objects or functions. `apiError`, `offline`, `sequence` and `deferred` cover failures, changing replies and pending requests.
- Pass `{ path: "/ujian/$code" }` for routes with params. Read `view.router` to check navigation.
- Import the helper before the route, so clients that capture `fetch` on import are covered.
- Shared fixtures live in `apps/web/src/test/fixtures/`.
- Keep each test short. Prefer `fireEvent` or `userEvent.setup({ delay: null })`, small fixtures, `getByLabelText` on large pages and fake timers. The suite allows 20 seconds per test and 5 seconds per wait so that a busy machine does not fail it.

## Browser suite

`pnpm e2e` runs `apps/web/e2e/*.spec.ts` in headless Chromium. It creates a temporary SQLite database, seeds a dev teacher and starts the API, a development-mode build of the web app and a fake AI provider on separate ports, ignoring the root `.env`.

- Install the browser once with `pnpm --filter @teacher-exam/api exec playwright install --only-shell chromium`.
- `E2E_API_PORT`, `E2E_WEB_PORT` and `E2E_AI_PORT` override the default ports 3410, 5410 and 8410.
- Uncaught page errors fail the run. Failures leave screenshots, traces and server logs in `apps/web/e2e/artifacts/`.
- CI runs the suite in its own job.

## Refactoring

Before restructuring code, make sure the behavior suite passes on the unchanged code. Then change the code without weakening those assertions.
