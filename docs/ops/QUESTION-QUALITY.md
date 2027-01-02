# Question quality signals

The API records how teachers treat generated questions in the `question_quality_events` table (D1 on Cloudflare, SQLite on Node). Use it to find the subjects, grades, models and prompt versions where generation is weakest. Rows stay in the app's own database.

## What one row means

| Column | Meaning |
|---|---|
| `exam_id` | The exam. Rows are deleted with it. |
| `question_id` | The question. Rows outlive a deleted question. |
| `kind` | `generated` once per question, then `edited`, `replaced` or `deleted` for each change. `undone` repeats the latest `replaced` row when the teacher restores the previous version. |
| `model`, `prompt_version` | The configured model and the prompt fingerprint that first produced the question. Later events keep these values. The fingerprint matches `langfuse.version` in [AI traces](AI-TRACING.md). |
| `subject`, `grade`, `exam_type`, `source_mode`, `review_mode` | Exam settings at generation time. A custom subject is `NULL`. |
| `changed_fields` | Comma-separated list of `type`, `text`, `options`, `statements`, `correct`. |
| `change_size` | Percent of characters rewritten across the changed text fields, from 0 to 100. A key-only edit is 0. |
| `key_changed` | 1 when the answer key differs. |
| `findings` | Comma-separated [quality check](AI-GENERATION.md) codes, or `NULL`. On `generated` rows these are the findings at generation; on later rows, the findings the question had before the change. |
| `direction` | The one-tap replacement direction (`easier`, `harder`, `simpler`, `new_context`, `wrong_key`), or `NULL`. |
| `created_at` | Epoch milliseconds. |

Rows hold no question text, topics, replacement hints or user ids. Anyone with database access can still join `exam_id` back to its owner, so share query results only.

## Coverage and limits

- Only questions produced by exam generation after this table was added have rows. Copied exams (including "Edit lembar" copies and "Pakai lembar"), hand-written questions, older questions and placeholders from incomplete generation are excluded.
- Accepting or reordering a question and changing its image write nothing. An unchanged question is one with no `edited` or `deleted` event and no `replaced` event still in effect, which includes exams nobody reviewed.
- Compare review modes separately. `fast` accepts every unflagged question by default, so its unchanged rate runs higher.
- For MiniMax, `model` shows the Anthropic model when PDF images were requested. A PDF attached automatically because it had almost no text is recorded under the MiniMax model.
- Rows older than 90 days are deleted by the scheduled handler, like `generation_outcomes`.
- Writes are best effort. A failed write logs `question quality event not recorded` and never blocks generation, an edit or a deletion.

## Queries

Run them the same way as the [generation outcome queries](GENERATION-OUTCOMES.md#running-a-query). `apps/api/src/routes/__test__/question-quality.test.ts` runs every query below.

Rates by subject, grade, model and prompt version, split by review mode. A question can count in more than one of edited, key changed, replaced and deleted. `key_changed_pct` counts manual edits only, and undone replacements do not count.

```sql
WITH per_question AS (
  SELECT
    coalesce(subject, 'custom') AS subject,
    grade,
    model,
    prompt_version,
    review_mode,
    max(kind = 'edited') AS edited,
    max(kind = 'edited' AND key_changed = 1) AS rekeyed,
    sum(kind = 'replaced') > sum(kind = 'undone') AS replaced,
    max(kind = 'deleted') AS deleted
  FROM question_quality_events
  GROUP BY question_id
  HAVING max(kind = 'generated') = 1
)
SELECT
  subject,
  grade,
  model,
  prompt_version,
  review_mode,
  count(*) AS questions,
  round(100.0 * avg(edited = 0 AND replaced = 0 AND deleted = 0), 1) AS unchanged_pct,
  round(100.0 * avg(edited), 1) AS edited_pct,
  round(100.0 * avg(rekeyed), 1) AS key_changed_pct,
  round(100.0 * avg(replaced), 1) AS replaced_pct,
  round(100.0 * avg(deleted), 1) AS deleted_pct
FROM per_question
GROUP BY subject, grade, model, prompt_version, review_mode
ORDER BY subject, grade, model, prompt_version, review_mode
```

What teachers edit, and how heavily, by exam type and source:

```sql
SELECT
  exam_type,
  source_mode,
  changed_fields,
  count(*) AS edits,
  round(avg(change_size), 1) AS avg_change_size
FROM question_quality_events
WHERE kind = 'edited'
GROUP BY exam_type, source_mode, changed_fields
ORDER BY edits DESC
```

Why teachers replace questions, and how often they undo it:

```sql
SELECT
  coalesce(direction, 'none') AS direction,
  sum(kind = 'replaced') AS replacements,
  sum(kind = 'undone') AS undone,
  round(100.0 * sum(kind = 'undone') / sum(kind = 'replaced'), 1) AS undone_pct
FROM question_quality_events
WHERE kind IN ('replaced', 'undone')
GROUP BY 1
ORDER BY replacements DESC
```

How often questions flagged at generation were later changed, compared with unflagged ones:

```sql
WITH per_question AS (
  SELECT
    max(kind = 'generated' AND findings IS NOT NULL) AS flagged,
    max(kind IN ('edited', 'deleted')) OR sum(kind = 'replaced') > sum(kind = 'undone') AS changed
  FROM question_quality_events
  GROUP BY question_id
  HAVING max(kind = 'generated') = 1
)
SELECT
  flagged,
  count(*) AS questions,
  round(100.0 * avg(changed), 1) AS changed_pct
FROM per_question
GROUP BY flagged
ORDER BY flagged
```
