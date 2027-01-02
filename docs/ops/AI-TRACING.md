# AI tracing with Langfuse

The API can send one trace per AI operation to [Langfuse](https://langfuse.com/integrations/native/opentelemetry) over OTLP/HTTP. Tracing is off until both keys are set. The same exporter runs on Node and on Cloudflare Workers.

## Setup

1. Create a Langfuse project (the free Cloud Hobby plan is enough to start) and a project API key. If asked for a permission set, choose **Application**.
2. Set these variables:

| Name | Value |
|---|---|
| `LANGFUSE_PUBLIC_KEY` | Public key of the API key, or the project ID when the key has no public key |
| `LANGFUSE_SECRET_KEY` | Secret key. Keep it out of git. |
| `LANGFUSE_BASE_URL` | Optional. Defaults to `https://cloud.langfuse.com` (EU). Use `https://us.cloud.langfuse.com` for the US region. |

- **VPS:** add them to `.env.production` on the server and recreate the `api` container. `docker-compose.prod.yml` passes them through.
- **Workers:** `pnpm exec wrangler secret put LANGFUSE_SECRET_KEY --env production`, and the same for the other two.

To turn tracing off, remove either key.

## What a trace contains

| Trace | Child spans |
|---|---|
| `exam.generate` | `retrieval`, one `model.*` span per model call, `parse`, `answer_key_check` when requested, `quality` |
| `question.regenerate` | `retrieval`, one `model.*` span per model call, `quality` |
| `exam.validate` | `retrieval`, one `model.*` span per model call |
| `exam.discussion` | one `model.streamText` span |
| `question.image` | one `model.*` span: `generateImage` for a generated picture, `generateText` for an SVG drawing |

Every span carries `langfuse.version`, a fingerprint of the generation, repair, replacement and answer-key prompts that changes whenever their wording changes.

Generation traces carry `outcome_id` (equal to `generation_outcomes.id`), `mode`, `subject`, `grade`, `exam_type`, `source_mode`, `review_mode`, `questions_target`, `questions_count`, `answer_key_check`, `parts` (parallel parts), `repair_rounds`, `outcome` and `failure_stage`. Replacement traces carry the same exam settings plus `question_type`, `direction` and `grounding`. Discussion traces carry `subject`, `grade`, `exam_type`, `questions_count` and `replaces` (true when the teacher regenerated an existing pembahasan). A discussion stream keeps running and is traced even if the browser disconnects, and a failed save marks the trace failed. The root span also has `cost_usd`.

The `quality` span holds the share of questions passing each [quality check](AI-GENERATION.md), from 0 to 1, plus `overall`. On a replacement it holds `overall` and only the failed checks. `answer_key_mismatch` appears only when the key check solved at least one question. The `answer_key_check` span records `mode`, `checked`, `solved` and `mismatches`, parents its model call, and is marked failed with an `error_kind` when the check fails.

The `retrieval` span carries the status (`ok`, `low_relevance`, `error`), chunk and topic counts, context size and step names described in [RETRIEVAL.md](RETRIEVAL.md#summary-for-logs-and-traces).

Model spans carry the model, input, output, cached and reasoning tokens, finish reason, `operation` and `attempt`. During generation they also carry `stage` (`generate`, `repair`, `answer_key_check`), `requested` questions and, for parallel generation, `part`. Failed calls add `error_kind` (`http_<status>`, `truncated`, `invalid_output`, `timeout`, `credit`, `network`, `interrupted`, `provider_error`). `timeout` covers both the per-call deadline and the overall generation budget. A retry or plain-text fallback after a failed call in the same attempt records that kind as `fallback_reason`. Token usage is kept for truncated and unparsable output.

Cost is estimated for `gpt-6-luna` at OpenAI standard list prices (`apps/api/src/lib/ai-provenance.ts`). For other models Langfuse applies its own price table, where you can add a custom model price.

`[ai]` log lines written during a traced operation include the matching `traceId`.

## Privacy

Traces hold metadata only: fixed-list settings, counts, timings, model names and error codes. Prompts, model output, topics, class context, example questions, teacher hints, PDF text, error messages, user ids and emails are never exported, and there is no setting to enable them. Database and HTTP spans are not sent. Capturing content would need redaction and an updated privacy notice first.

## Delivery

Each trace is sent once, in the background, when the operation ends. On Workers the send is kept alive with `ctx.waitUntil`, including for a discussion stream that outlasts the start of the response. A failed or slow export (5 second limit) is dropped and logged as `ai_trace_export_failed`. It never fails or delays generation.
