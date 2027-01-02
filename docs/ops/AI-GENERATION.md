# AI generation limits and settings

All settings are optional environment variables. `docker-compose.prod.yml` passes them from `.env.production`; on Workers, set them as Worker vars.

## Deadlines

Each provider request has a deadline. When it expires the request is aborted and the teacher sees "Penyedia AI tidak menjawab tepat waktu. Coba lagi sebentar."

| Operation | Variable | Default |
|---|---|---|
| Exam generation | `AI_TIMEOUT_GENERATE_MS` | 300 s |
| Question replacement | `AI_TIMEOUT_REGENERATE_MS` | 120 s |
| Validation chunk, answer-key check | `AI_TIMEOUT_VALIDATION_MS` | 120 s |
| Pembahasan | `AI_TIMEOUT_DISCUSSION_MS` | 180 s |
| Question image | `AI_TIMEOUT_IMAGE_MS` | 120 s |

`AI_TIMEOUT_MS` replaces every default that has no per-operation value.

`AI_GENERATION_BUDGET_MS` (default 480 s) caps one whole generation, including retries, repairs and the answer-key check. Questions finished before the budget runs out are kept and the rest become placeholders. On the VPS, Caddy closes a synchronous request after 5 minutes, so a direct `POST /api/ai/generate` can end there first.

## Retries and call limits

- 401 and 403 fail at once.
- 408, 409, 429, 5xx and dropped connections are retried up to 2 times with exponential backoff (1 s, 2 s). An exhausted quota is not retried.
- A structured call falls back to plain text only when the provider rejects the schema or the output cannot be decoded. Each fallback logs `ai.structured.fallback` with its `reason`.
- Valid questions are kept. Up to 2 repair rounds ask only for the missing or invalid ones.

| Limit | Single call | Parallel (at most 5 parts) |
|---|---|---|
| Generation calls | 3 | 15 |
| Provider requests, worst case (6 per call) | 18 | 90 |

The answer-key check adds at most 1 call (3 provider requests).

## Parallel generation

`AI_PARALLEL_GENERATION=1` splits sheets of more than 10 questions into parts of 5–10 with a fixed type, topic and difficulty per slot, and generates the parts at the same time. Smaller sheets and requests with an attached PDF file stay in one call. A part that fails is retried once on its own.

It is off by default. The only measurements so far come from a simulated provider (5 s fixed plus 4.5 s per question, ±20%, 20 runs, tokens estimated at 4 characters each, questions drawn from a pool of 400):

| Questions | Mode | Median | p95 | Input tokens | Duplicates |
|---|---|---|---|---|---|
| 20 | single | 95 s | 111 s | 16,250 | 0% |
| 20 | parallel | 57 s | 61 s | 32,913 | 1.0% |
| 40 | single | 184 s | 216 s | 16,251 | 0% |
| 40 | parallel | 59 s | 61 s | 65,826 | 4.3% |

Every part resends the source material. Before turning it on, measure the real provider:

```bash
pnpm --filter @teacher-exam/api bench:parallel --live --runs=3
```

## Tuning

| Variable | Default |
|---|---|
| `AI_MAX_TOKENS_GENERATE` | 32000 |
| `AI_MAX_TOKENS_DISCUSSION` | 16000 |
| `AI_MAX_TOKENS_VALIDATION` | 8000 |
| `AI_REASONING_EFFORT_GENERATE`, `_DISCUSSION`, `_VALIDATION` | unset (OpenAI only, for example `low`) |

Replacement uses the generation cap and effort. The answer-key check uses the validation ones.

## Quality checks

Every generation checks type and difficulty mix, topic coverage, duplicate options, near-duplicate questions and answer-letter balance. Flagged questions stay `pending` with `needs_review`, also in Cepat mode. Scores (share of questions passing each check) go to the `exam.quality` span as `quality.<check>` and, with `AI_LOG=1`, to the `api.ai.generate.quality` log. They also reach the `quality` span in [AI traces](AI-TRACING.md), the `qualityChecks` metric in [generation evals](../qa/generation-evals.md), and finding codes are kept with [quality signals](QUESTION-QUALITY.md).

`answerKeyCheck` on the generate request (`off` by default, `sampled`, `always`) solves questions again without their keys. `sampled` takes a quarter of the sheet, at least 3. A failed check flags nothing. In the same simulation a 20-question sheet took 16 s and about 3,300 input tokens more with `sampled`, and 37 s and about 3,900 more with `always`.

## Source material after generation

Replacement and validation reuse the exam's stored source. When the teacher's PDF is deleted or has no usable text, `combine` exams fall back to the curriculum corpus and `pdf_guru` exams to the topic alone. The fallback logs `ai.grounding.fallback`.

## Verifying structured output

Run `pnpm --filter @teacher-exam/api qa:live-ai` for one curriculum subject and for Matematika, which sends the schema with figures. The provider accepted the schema when the API log has no `ai.structured.fallback` entry.
