# Generation outcomes

The API writes one row per exam generation attempt to the `generation_outcomes` table in the app's own database (D1 on Cloudflare, SQLite on Node). It is there to answer two early-stage questions: are teachers generating exams, and when generation fails, where does it fail? Nothing is sent to an outside service.

## What one row means

| Column | Meaning |
|---|---|
| `id` | Attempt id. A direct request gets a fresh id. A queued request uses its generation job id, so a retried job stays one row. |
| `mode` | `direct` (`POST /api/ai/generate`) or `queued` (`asyncJob: true`, run by the scheduled handler). |
| `status` | `queued`, `running`, `success`, `partial` (saved, but some questions became placeholders) or `failed`. |
| `failure_stage` | Only for `failed`: `validation`, `conflict`, `insufficient_materi`, `ai`, `database`, `curriculum`, `timeout` (queued job stuck twice) or `unknown`. |
| `source_mode`, `subject`, `grade`, `exam_type`, `review_mode` | Request settings from fixed lists. A custom subject label is stored as `NULL`. |
| `questions_target`, `questions_count` | Questions asked for and questions actually generated (placeholders excluded). |
| `retry_count` | How many times a stale queued job was put back in the queue. |
| `queue_wait_ms`, `duration_ms` | Time spent waiting in the queue, then time spent generating. |
| `created_at`, `started_at`, `finished_at` | Epoch milliseconds. |

The table never stores user ids, names, emails, topics, free-text topics, class context, question text, prompts, PDFs, storage keys, secrets or error messages. The failure stage comes from the result type, not from error text.

The rows are not anonymous on their own. A queued row's `id` is the generation job id, and `generation_jobs.input_json` holds that teacher's user id and request, so anyone with database access can join the two. Share query results (counts and rates), not raw rows.

Rows older than 90 days are deleted by the scheduled handler, which runs every minute.

Writes are best effort. If an outcome write fails (for example, the table is missing), generation goes ahead unchanged and the API logs `generation outcome not recorded`.

Token usage is not stored in this table. See [Token usage](#token-usage) below.

## Running a query

Locally, against the SQLite file:

```bash
sqlite3 data/teacher-exam.sqlite "<query>"
```

Against a deployed Worker's D1 database (read-only queries; needs Wrangler access to the account):

```bash
pnpm exec wrangler d1 execute teacher-exam-production --env production --remote --command "<query>"
```

## Queries

Every query below is run against synthetic rows in `apps/api/src/__test__/generation-outcomes-workerd.test.ts`, so the SQL stays valid.

Attempts, outcomes and failure rate for the last 7 days. The failure rate counts only finished attempts.

```sql
SELECT
  count(*) AS attempts,
  sum(status = 'success') AS succeeded,
  sum(status = 'partial') AS partial,
  sum(status = 'failed') AS failed,
  sum(status IN ('queued', 'running')) AS in_flight,
  round(100.0 * sum(status = 'failed') / nullif(sum(status IN ('success', 'partial', 'failed')), 0), 1) AS failure_rate_pct
FROM generation_outcomes
WHERE created_at >= (cast(strftime('%s', 'now', '-7 days') AS integer) * 1000)
```

Where failures happen in the last 7 days:

```sql
SELECT failure_stage, mode, count(*) AS failures
FROM generation_outcomes
WHERE status = 'failed'
  AND created_at >= (cast(strftime('%s', 'now', '-7 days') AS integer) * 1000)
GROUP BY failure_stage, mode
ORDER BY failures DESC
```

Daily trend by mode, with average and slowest generation time:

```sql
SELECT
  date(created_at / 1000, 'unixepoch') AS day,
  mode,
  count(*) AS attempts,
  sum(status = 'failed') AS failed,
  round(avg(duration_ms) / 1000.0, 1) AS avg_seconds,
  round(max(duration_ms) / 1000.0, 1) AS max_seconds,
  round(avg(queue_wait_ms) / 1000.0, 1) AS avg_queue_seconds
FROM generation_outcomes
GROUP BY day, mode
ORDER BY day DESC, mode
```

Failure rate by source and subject, to find a weak combination:

```sql
SELECT
  source_mode,
  coalesce(subject, 'custom') AS subject,
  count(*) AS attempts,
  round(100.0 * sum(status = 'failed') / nullif(sum(status IN ('success', 'partial', 'failed')), 0), 1) AS failure_rate_pct,
  round(100.0 * sum(status = 'partial') / nullif(sum(status IN ('success', 'partial', 'failed')), 0), 1) AS partial_rate_pct
FROM generation_outcomes
GROUP BY source_mode, subject
ORDER BY attempts DESC
```

Attempts that never finished (a Worker that stopped mid-request, or a queue that is not draining):

```sql
SELECT id, mode, status, retry_count, datetime(created_at / 1000, 'unixepoch') AS created
FROM generation_outcomes
WHERE status IN ('queued', 'running')
  AND created_at < (cast(strftime('%s', 'now', '-1 hour') AS integer) * 1000)
ORDER BY created_at
```

## Token usage

For per-attempt tokens and cost, turn on [AI tracing](AI-TRACING.md). Each generation trace carries `outcome_id`, which equals `generation_outcomes.id`, and groups every model call of that attempt.

Token counts also appear in the API logs, one line per AI call. A single attempt can make several calls, and validation and discussion log the same way. With tracing on, each line has a `traceId` that groups the calls of one operation. Without it, these lines cannot be joined to `generation_outcomes` rows, so do not add them up and call the result a per-attempt total.

A successful call logs a line like this:

```text
[ai] {"scope":"ai.languageModel.generateObject","model":"gpt-6-luna","durationMs":4210,"finishReason":"stop","usage":{"inputTokens":5120,"outputTokens":2380,"totalTokens":7500,"cachedInputTokens":4096}}
```

- `scope` names the call type. `ai.languageModel.generateObject` is structured output, which exam generation and curriculum validation use first. `ai.languageModel.generateText` is plain text, used for discussion and as the fallback when structured output fails.
- `usage` holds only token counts for that one call: `inputTokens`, `outputTokens`, `totalTokens`, and `reasoningTokens` or `cachedInputTokens` when the provider reports them. A missing field means the provider did not report it, not zero. The line never contains the prompt or the model's output.
- Success lines are written only when `AI_LOG=1` (or in local dev). Failed calls always log a `warn` line, which has no usage.

Where to read them:

Only lines with a `usage` field hold token counts. Other `[ai]` lines are not content-free: generation and failure lines can carry exam ids and provider error messages. Filter for `"usage"` and keep the rest out of anything you share.

- **Node (VPS):** `docker compose -f docker-compose.prod.yml logs api | grep '^\[ai\]' | grep '"usage"'`, with `AI_LOG=1` in `.env.production`.
- **Worker:** Workers Logs is already on (`observability.enabled` in `wrangler.jsonc`). Set an `AI_LOG = "1"` var for the environment, then filter the Workers Logs view for messages that start with `[ai]` and contain `"usage"`, or stream them with `pnpm exec wrangler tail --env production --search '"usage"'`. Workers Logs keeps lines for a few days only, so use it for spot checks, not trends.
