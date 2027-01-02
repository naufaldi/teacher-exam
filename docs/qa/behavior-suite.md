# Behavior suite map

Each feature has one main suite. Add new cases there. When rewriting a suite, keep an equivalent assertion for every behavior in the last column. `docs/qa/testing-strategy.md` explains how to write them.

## API

Paths are relative to `apps/api/src/routes/__test__/`.

| Feature | Suite | Must stay covered |
|---|---|---|
| Classes and roster | `classes.test.ts` | Ownership, input validation, roster edits mark the class changed |
| Online sessions | `sessions.test.ts` | Ownership, redacted questions only inside the window, deadlines and grace, first submission wins, foreign tokens rejected, answer keys hidden while active, per-student rate limits |
| Grading and results | `results.test.ts` | Scoring for every question type, one result per student under concurrency, D1 bind limit, ownership |
| Analytics | `analytics.test.ts` | Aggregation across sessions and exams, ownership |
| Super admin | `admin.test.ts`, `admin-manage.test.ts` | Every endpoint denies anonymous callers and teachers, confirmed deletes, stale edits rejected, locks during sessions and attempts, change and audit row written together |
| Account deletion | `account.delete.test.ts` | Confirmation, only the caller's data, super admin protected |
| Super admin sign-in | `../../lib/__test__/super-admin-*.test.ts` | Google never confers admin, bootstrap and password reset |

## Web

Paths are relative to `apps/web/src/routes/__test__/`.

| Feature | Suite | Must stay covered |
|---|---|---|
| Main teacher journey | `apps/web/e2e/teacher-journey.spec.ts` | Sign-in, generate, review, finalize, PDF export, public share page |
| Kelas | `_auth.kelas.test.tsx` | Create, edit and delete, validation, incomplete legacy classes |
| Online exam management | `_auth.ujian-online.test.tsx` | Feature flag, scheduling, monitoring, confirmed closing, grading, public exposure warning |
| Student exam | `ujian/` | Joining, resuming, exact answers per type, single submission, auto-submit at the deadline |
| Paper correction | `_auth.correction.test.tsx`, `../../lib/__test__/correction-state.test.ts` | Scoring per question type, invalid legacy keys excluded, rekap kept across students |
| Analytics | `_auth.analytics.test.tsx` | Empty and failed results, no answer-key download |
| Onboarding and profile | `_auth.onboarding.test.tsx`, `_auth.profile.test.tsx` | Required fields, saved profile, logo validation |
| Admin | `_auth.admin.test.tsx`, `masuk-admin.test.tsx` | Teachers turned away, sign-in errors, confirmed deletes, edit conflicts, locks |

## Shared and database

| Feature | Suite | Must stay covered |
|---|---|---|
| Schemas | `packages/shared/src/schemas/__test__/` | Custom validation and limits, no answer keys in public session data |
| Diagrams | `packages/shared/src/__test__/diagram.test.ts` | Validation, rendering and property checks |
| Database constraints | `packages/db/src/schema/__test__/constraints.test.ts`, `packages/db/src/__test__/uniqueness-migrations.test.ts` | Uniqueness, cascades, indexes, duplicate rows stop a migration without data loss |

## Not yet consolidated

These areas still use several files or mocked databases. Move them onto the shared harnesses when their current feature work lands.

| Feature | Current suites | Must stay covered |
|---|---|---|
| Exams and questions | `exams/`, `questions*.test.ts`, `public-exams*.test.ts` | Ownership, finalize and share rules, private by default |
| Bank and templates | `bank/`, `templates/` | Public visibility, copied content, ownership |
| AI generation | `ai/`, `apps/api/src/services/__test__/`, `apps/api/src/lib/__test__/*prompt*` | Composition, source modes, Fase A prompt coverage |
| PDF uploads and jobs | `pdf-uploads/`, `apps/api/src/jobs/__test__/` | Ownership, deletion, Worker runtime behavior |
| Export | `apps/api/src/api/services/__test__/export-*` | Content per variant, one real Chromium smoke test |
| Web pages | `review/`, `preview/`, `_auth.generate*.test.tsx`, `_auth.dashboard`, `_auth.history`, bank, templates, share, privacy | Review decisions, failed generation, export, privacy settings |
