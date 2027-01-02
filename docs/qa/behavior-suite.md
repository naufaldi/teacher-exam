# Behavior suite map

Each feature has one main suite. Add new cases there. When rewriting a suite, keep an equivalent assertion for every behavior in the last column. `docs/qa/testing-strategy.md` explains how to write them.

## API

Paths are relative to `apps/api/src/routes/__test__/`.

| Feature | Suite | Must stay covered |
|---|---|---|
| Exams | `exams.test.ts` | Ownership on every endpoint, redacted public bank reads, hidden during active sessions, finalize rules, atomic D1 copies, D1 round-trip budgets, share and unshare |
| Questions | `questions.test.ts` | Ownership, type conversion, draft-only composition, sheet limits, rollback and concurrent deletes, image validation |
| Question replacement | `regenerate.test.ts` | Original type, topic and difficulty kept, original survives failures, undo until edited, undo copy dropped on copy and finalize |
| Pembahasan | `discussion.test.ts` | SSE order, stored before done, failure keeps the old text, stale marking |
| Bank | `bank.test.ts` | Exact private and public shapes, two D1 reads per page, ownership, other teachers' private fields dropped on reuse, reuse error order |
| Templates | `templates.test.ts` | Ownership, CRUD and apply, recovered Generate settings |
| Public exams | `public-exams.test.ts` | No owner or source data, accepted questions only, hidden during active sessions, per-IP limit |
| Export endpoints | `export.test.ts` | Ownership, final only, file names, kop inputs, public export without owner data, 502 on failure |
| Question quality | `question-quality.test.ts` | No content stored, copies and hand-written questions ignored, never blocks writes, retention, documented queries |
| D1 runtime | `exams-d1-runtime.test.ts` | 100-bind limit, persisted rate limit in two trips, one session lookup per request |
| Question mapping | `../../lib/__test__/question-mapper.test.ts` | Round trip per type, malformed keys flagged |
| Curriculum validator | `../../services/__test__/ValidatorService.test.ts` | Status merging, chunking and fallback, per-chapter material |
| Exam generation | `ai.test.ts` | 401 for anonymous callers, validation before any AI call, error status and `_tag`, nothing stored on failure, D1 bind limit, writes only under the current lease, generate-stream ownership, one stale-job retry (#212), bounded repair and placeholders, budget abort, flawed questions held for review |
| PDF-grounded generation | `ai-pdf.test.ts` | Foreign PDFs hidden in both modes and in rebuilt grounding, processing and scanned PDFs refused, PDF facts sent once, facts past chunk 150 found, curriculum-only sheets free of PDF text |
| Generation prompts | `../../lib/__test__/prompt.test.ts`, `../../lib/__test__/pembahasan-prompt.test.ts` | Fase A guidance, only the requested phase and grade, grounding per source mode, consistent counts and output contract, subject-only rules |
| Parsing and quality | `../../lib/__test__/parse-generated-questions.test.ts`, `../../lib/__test__/question-quality-checks.test.ts` | Partial salvage, LaTeX and diagram checks, math label matching (#233), answer-key check hides the key, source page needs real support |
| PDF page coverage | `../../lib/__test__/pdf-page-coverage.test.ts` | Unreadable pages reported only to the owner |
| AI service | `../../services/__test__/AiService.test.ts` | Model per operation, bounded retries, structured-to-text fallback, timeouts, MiniMax PDFs go to Anthropic |
| OpenAI adapter | `../../lib/effect-ai/__test__/openai.test.ts`, `../../lib/effect-ai/__test__/openai-pdf-body.test.ts` | `store: false` on the official endpoint, no content in logs, strict wire schema, streaming, exact and low-memory PDF bodies on Workers |
| AI config and outcomes | `../../lib/__test__/ai-config.test.ts` | No silent provider fallback, prompt fingerprint and cost, outcome classification, image model timeout |
| AI tracing | `../../api/__test__/ai-tracing.test.ts` | No teacher content in traces, one trace per operation, exporter failure never blocks |
| Generation evals | `../../../evals/__test__/scoring.test.ts`, `../../../evals/__test__/judge.test.ts`, `../../../evals/__test__/evals.test.ts` | Fixture baseline, blind key check, cost limit, no live runs in CI |
| Export content | `../../api/services/__test__/export-fidelity.test.ts` | Content per variant in HTML and DOCX, kop, math and markdown, escaped input, no answer key in student variants, sheet credit |
| Export runtime | `../../api/services/__test__/export-service.test.ts` | One real Chromium smoke test, only data URLs loaded, shared browser with two concurrent renders, recovery and cleanup, Worker Browser Run, DOCX images and fallback, unsafe SVG skipped |
| Retrieval | `../../lib/retrieval/__test__/retrieval-service.test.ts` | Ownership and deleted PDFs, bounded reads and scan cap, content-free logs, DB error handling per source mode, same result on Node and D1 |
| Ranking and chunking | `../../lib/retrieval/__test__/ranking.test.ts` | Chunk boundaries, Indonesian word forms, memory regression on long topic lists |
| Retrieval recall | `../../lib/retrieval/__test__/retrieval-recall.test.ts` | Recall thresholds and context size |
| Curriculum corpus | `../../curriculum/__test__/curriculum-output.test.ts`, `../../curriculum/__test__/manifest.test.ts` | Output schema per book, bundled corpus and chapter manifest in sync, generation readiness, chapter selection |
| Curriculum endpoints | `curriculum.test.ts` | Catalog readiness, chapters and tips, fallback when the corpus is empty or unreadable |
| Prompt corpus formatting | `../../lib/__test__/compact-corpus.test.ts` | Every corpus word kept, teacher PDF text untouched, compact parameter JSON |
| Curriculum scripts | `../../../scripts/__test__/curriculum-scripts.test.ts`, `../../../scripts/__test__/curriculum-download-books.test.ts` | Official PDF hosts and safe filenames, idempotent per-chapter indexing, PDF split budget |
| Auth and dev login | `../../lib/__test__/auth.test.ts` | Anonymous callers rejected, logo kept out of the session, dev login only locally, trusted origins, password attempt limits, guard wired in both entry points |
| Super admin sign-in | `../../lib/__test__/super-admin-*.test.ts` | Google never confers admin, generic sign-in errors, sign-out ends access, bootstrap and password reset |
| Rate limits | `../../api/middleware/__test__/rate-limit.test.ts` | Per-user and shared AI windows, spoofed IP headers ignored, atomic persisted counters on D1 |
| Health | `../../api/handlers/__test__/health-ai.test.ts` | Public health never calls the provider, live probe only from loopback |
| Routing and CORS | `../../api/__test__/bridge.test.ts`, `../../__test__/worker-api-runtime.test.ts` | Auth, PDF and API routing on Node and Worker, CORS only for trusted origins, boot retry, cron phases isolated |
| PDF uploads | `pdf-uploads/pdf-uploads.post.test.ts`, `../../api/bridge/__test__/single-file-form.test.ts` | Invalid and oversized files refused, chunked bodies bounded, ambiguous forms left to the native parser |
| PDF deletion | `../../lib/__test__/pdf-deletion.test.ts` | Ownership, content erased on SQLite and D1, retries after storage failure, races with uploads and ingest, nothing private logged |
| PDF text extraction | `../../lib/__test__/pdf-text-extract.test.ts` | Encrypted PDFs refused, page cap, no partial text, bounded memory |
| Background jobs | `../../jobs/__test__/jobs.test.ts` | One run per job, stale leases discarded, worker cap, atomic corpus import within D1 limits |
| Object storage | `../../api/services/__test__/object-storage.test.ts` | Same contract on every backend, missing objects, backend selection |
| Worker runtime | `../../__test__/*workerd.test.ts` | Real D1, R2 and cron behavior in workerd |
| Classes and roster | `classes.test.ts` | Ownership, input validation, roster edits mark the class changed |
| Online sessions | `sessions.test.ts` | Ownership, redacted questions only inside the window, deadlines and grace, first submission wins, foreign tokens rejected, answer keys hidden while active, per-student rate limits |
| Grading and results | `results.test.ts` | Scoring for every question type, one result per student under concurrency, D1 bind limit, ownership |
| Analytics | `analytics.test.ts` | Aggregation across sessions and exams, ownership |
| Super admin | `admin.test.ts`, `admin-manage.test.ts` | Every endpoint denies anonymous callers and teachers, confirmed deletes, stale edits rejected, locks during sessions and attempts, change and audit row written together |
| Account deletion | `account.delete.test.ts` | Confirmation, only the caller's data, super admin protected |

## Web

Paths are relative to `apps/web/src/routes/__test__/`.

| Feature | Suite | Must stay covered |
|---|---|---|
| Main teacher journey | `apps/web/e2e/teacher-journey.spec.ts` | Sign-in, generate, review, finalize, PDF export, streamed pembahasan, public share page |
| Generate | `_auth.generate.test.tsx`, `../../components/generate/__test__/generate-progress-dialog.test.tsx` | Grade-specific subjects and phase copy, topics reset on grade change, exact payload, composition limits, async progress, failures and retry, named progress bars |
| Generate from PDF | `_auth.generate.pdf.test.tsx` | Waits for ingestion within nine reads, retry without re-upload, no generation after leaving, Retry-After on library refresh, unreadable pages, no curriculum claim for PDF-only, confirmed delete |
| Templates and reuse | `templates-reuse.test.tsx`, `../../lib/__test__/generate-defaults.test.ts` | Reuse from Riwayat, per-teacher defaults, unavailable topics, subjects and PDFs, save, apply, rename and confirmed delete |
| Review decisions, finalize and sheet details | `review/review.test.tsx` | Mode switching keeps `examId`; accept and rollback; flagged questions block preview; curriculum check and filter; prefilled details saved before finalize; template apply and save, dropping duration <= 0 |
| Replacing questions | `review/review.replace.test.tsx` | Guided replacement, undo and its loss after edits; retries reuse input; one-tap fix asks before dropping a visual; failed generation recovery |
| Editing and composing questions | `review/review.edit.test.tsx` | Diff-only PATCH without status, rollback; math repair; images; add, move, delete and conflict reload; composing hidden on final and foreign sheets |
| Preview and pembahasan | `_auth.preview.test.tsx` | Drafts go to Review, saved school on the letterhead, owner-only actions, confirmed copy and regeneration, layout and key per question type, math and figures, student print hides keys, streamed and edited pembahasan |
| Public share | `share.$slug.test.tsx` | Loads without sign-in, accepted questions only, slug kept out of preview tags, public export, missing sheet |
| Export menu | `../../components/__test__/export-section-menu.test.tsx` | Format and print scope per part, answer-key warnings, print scope held until printing ends, local-only funnel, failures |
| Landing | `index.test.tsx` | Redirect when signed in, absolute Google callback, real subject coverage, privacy links, hydration |
| Privacy and account deletion | `privacy.test.tsx` | Same notice on both paths, processors and retention, deletion only after typing HAPUS |
| Share previews and crawling | `../../lib/__test__/share-preview.test.ts` | No slug in tags, escaped markup, origin ignores Host headers, private routes noindex and out of the sitemap, truthful structured data |
| Math notation | `help.notasi-matematika.test.tsx`, `../../components/__test__/math-text.test.tsx` | Repaired and malformed LaTeX, no visible delimiters |
| Dashboard | `_auth.dashboard.test.tsx` | Parallel loader requests, stats and weekly activity, tips context, draft vs final actions, delete and duplicate refresh the list |
| Riwayat | `_auth.history.test.tsx` | Load retry, filters including semester, per-status actions, actions on small screens, stale preview ignored, rename keeps question count, confirmed delete, share and revoke, duplicate |
| Bank Soal (signed-in and public) | `bank-soal-reuse.test.tsx` | Reuse opens Review with its mode, visibility toggle, filters and paging, grades 1-6, visitors cannot use or print, draft Preview redirects to Review |
| Signed-in layout | `_auth.test.tsx` | Redirects for signed-out, admin and incomplete profiles, prefetched data discarded on refusal, Admin link only for super admin, single sign-out, 401 handler cleared on unmount |
| API client | `../../lib/__test__/api.test.ts` | Error mapping for fetch and export, 401 clears cache, endpoint method/path/body table, sync vs queued generation, discussion stream, cache and prefetch rules |
| Session and auth client | `../../lib/__test__/session-cache.test.ts` | Session reuse limits and invalidation, absolute auth URL, dev login opt-in |
| Dashboard copy and activity | `../../lib/__test__/dashboard.test.ts` | Academic period, ready catalog only, weekly activity counted once per sheet and day |
| Web config | `../../__test__/web-config.test.tsx` | Caddy security headers, Worker asset caching, CSS import order, toast hydration |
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
| Exam schemas | `packages/shared/src/schemas/__test__/entities.test.ts`, `packages/shared/src/schemas/__test__/api.test.ts` | Answer-key rules, limits, date transform, source-mode rules, list items without discussion |
| Classroom and admin schemas | `packages/shared/src/schemas/__test__/classroom.test.ts` | No answer keys in public session data, admin edits reject identity fields, score ranges |
| Question images | `packages/shared/src/schemas/__test__/soal-image.test.ts` | SVG sanitizing, raster header checks, upload budget, legacy stored images |
| Exam sheet helpers | `packages/shared/src/__test__/exam-title.test.ts`, `packages/shared/src/__test__/exam-sheet-rules.test.ts`, `packages/shared/src/__test__/math-text.test.ts` | Automatic and custom titles, points and keys, school on final exams, LaTeX repair |
| Diagrams | `packages/shared/src/__test__/diagram.test.ts` | Validation, rendering and property checks |
| Database constraints | `packages/db/src/schema/__test__/constraints.test.ts`, `packages/db/src/__test__/uniqueness-migrations.test.ts` | Uniqueness, cascades, indexes, migration backup and rollback, duplicate rows stop a migration without data loss |
| Data migration | `packages/db/src/__test__/d1-load.test.ts`, `packages/db/src/__test__/import-legacy-export.test.ts` | Every row copied, non-empty targets and overwrites refused |
