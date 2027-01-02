# Generation quality evals

The suite in `apps/api/evals/` generates a fixed set of exams and scores them the same way on every run, so prompt, model and retrieval changes can be compared (issue #386).

## Status

| Item | Status |
|---|---|
| Dataset, scorers, runner, judges, reports | Available |
| Stored baseline | Offline fixture baseline only. It scores synthetic outputs and says nothing about any model. |
| Live baseline for `gpt-6-luna` | Not recorded. No working AI key was available when the suite was added. |
| Judge agreement with human labels | **Pending.** No teacher-labelled sample exists yet. |

## Commands

Run from the repository root. Relative paths in flags resolve from the directory you run the command in.

```bash
# Free. Scores the stored synthetic fixtures.
pnpm --filter @teacher-exam/api eval:offline

# Paid. Small live run.
pnpm --filter @teacher-exam/api eval:live --confirm-spend --limit 5 --max-cost-usd 0.5

# Paid. Records the first live baseline for the production model.
AI_PROVIDER=openai AI_MODEL=gpt-6-luna pnpm --filter @teacher-exam/api eval:live \
  --confirm-spend --limit all --max-cost-usd 2 \
  --record-baseline docs/qa/generation-evals-baseline-live.json
```

`eval:live` reads the usual `AI_PROVIDER`, `AI_MODEL` and key variables from the environment or the root `.env`. It needs no running server or database. Each case calls `executeGenerateExam` on a fresh in-memory SQLite database with every migration applied.

| Flag | Meaning |
|---|---|
| `--confirm-spend` | Required. Without it the command exits before any call. Live runs also refuse to start when `CI` is set. |
| `--limit <n\|all>` | Required. Runs the first `n` cases. The dataset interleaves subjects. |
| `--max-cost-usd <usd>` | Required. Budget for generation and judge calls together. |
| `--judge-model <model>` | Model for the blind check and rubric judge, on the same provider. Defaults to the generation model. |
| `--price <model>=<in>,<out>` | USD per million input and output tokens. Repeatable. Required for any model `estimateCostUsd()` cannot price. |
| `--answer-key-check <off\|sampled\|always>` | Runs the production [answer-key check](../ops/AI-GENERATION.md). Default `off`. Its model (`AI_DISCUSSION_MODEL`) must be priced. |
| `--replace` | Replaces the first question of each case through the production replacement path, rotating through the five directions. |
| `--total-soal <5-50>` | Overrides the question count of every case and uses the default mix. Use more than 10 with `AI_PARALLEL_GENERATION=1` to measure parallel generation. |
| `--baseline <file>` | Baseline to compare with. Defaults to `generation-evals-baseline-live.json` when present, otherwise the fixture baseline. |
| `--record-baseline <file>` | Saves this run as a baseline. Requires `--limit all` and a run with no errors. |
| `--out <dir>` | Report directory. Defaults to `apps/api/evals/runs/` (gitignored). |

Generation follows the production settings in [AI-GENERATION.md](../ops/AI-GENERATION.md), including repair rounds, deadlines, token caps and reasoning effort. The report notes the options above and parallel generation when set.

Prefer a different, stronger judge model. When the judge and generator share a model, the report says that judged scores may be optimistic.

## Cost tracking

The runner wraps `fetch` and records token usage from every model response, including responses that generation later rejects and retries. Because it works at the HTTP level, it does not depend on generation internals.

- Once spend reaches the limit, no further model calls are sent. The call that crosses the limit is still billed, so total spend can exceed the limit by the cost of one call, or of up to five with parallel generation. Each call records its stage: `generate`, `answer-key-check`, `replace`, `blind-check` or `rubric`.
- A case cut short by the limit is left out of the scores, but its calls stay in the totals. The report is still written and the command exits with status 1.
- The run stops if a successful response has no usage data, if a request names an unpriced model, or if generation succeeds without any metered call.
- Failed HTTP calls and network errors are counted at zero cost unless the response reports usage.
- Costs are list-price estimates. A gateway such as Astra Flow may bill differently; pass `--price` to override.

## Dataset

`apps/api/evals/dataset/v1.json` has 24 cases of 10 questions each:

- Subjects: Matematika 7, IPAS 5, Bahasa Indonesia 4, Bahasa Inggris 4, Pendidikan Pancasila 4.
- Phases: A 5, B 9, C 10. IPAS and Bahasa Inggris have no ready Fase A books.
- Exam types: `latihan`, `formatif`, `sts`, `sas`, `tka`.
- Requested questions: 180 `mcq_single`, 32 `mcq_multi`, 28 `true_false`.
- Two synthetic PDF cases, rendered to a real PDF and ingested: `pdf_guru` with retrieved text, and `combine` with the PDF attached.

Every topic is a Bab from `apps/api/src/curriculum/bab-manifest.json` in a subject and grade that is ready for generation. To change cases, add a new version file, point `loadDataset()` at it, refresh the fixtures and record a new baseline.

## Metrics

Every metric is between 0 and 1, and higher is better. A metric that does not apply to a case is `null` and is left out of the average.

| Metric | Measures |
|---|---|
| `validOutput` | Share of requested questions that were produced. |
| `typeMix` | Overlap with the requested question-type composition. |
| `difficultyMix` | Overlap with the difficulty distribution the prompt requests. |
| `topicCoverage` | Share of requested topics named in some question's `topic`. Multi-topic cases only, because the prompt requires the Bab name only there. |
| `uniqueness` | Share of questions that are not near-duplicates of an earlier one (word overlap of 0.8 or more). |
| `answerBalance` | How evenly `mcq_single` keys spread over a–d. Needs at least four. |
| `latexValidity` | Share of questions with valid LaTeX. Matematika only. |
| `diagramValidity` | Share of diagrams that are valid and agree with the key, counting diagrams generation stripped. |
| `qualityChecks` | Share of requested questions with no production quality finding. Live runs use the findings generation stored; fixtures go through the same checks. |
| `keyCheckPass` | Share of produced questions the production answer-key check did not flag. With `--answer-key-check` only. |
| `replacementValid` | 1 when the replacement was produced with the right type and no quality finding, else 0. With `--replace` only. |
| `answerAgreement` | Share of questions where the judge, without seeing the key, gives the same answer. |
| `grounding`, `gradeFit`, `distractors`, `clarity` | Share of questions the rubric judge passes on each criterion. |

A failed generation scores 0 on `validOutput`, `typeMix`, `difficultyMix` and `topicCoverage`. Judges see up to 24,000 characters of source material, split evenly across topics.

## Reports

Each run writes a JSON report and a Markdown summary with the model, judge model, `promptVersion()`, per-metric scores, tokens and cost. Live reports also give the number of repair rounds. The JSON also holds the generated questions with their finding codes, replacements, blind-check disagreements, judge verdicts and every metered call. Deltas use only the cases both runs scored, and the report warns when the source, dataset, model, judge or prompt version differs.

## Offline fixtures

`apps/api/evals/fixtures/outputs.json` holds 239 synthetic questions with planted defects. `apps/api/evals/__test__/fixtures.test.ts` scores them in CI at no cost and checks the result against `docs/qa/generation-evals-baseline-fixture.json`. If an intended change to a scorer, to `question-quality-checks.ts` or to `exam-type-profile.ts` moves these scores, run `eval:offline` and copy the new `metrics` and `cases` into that baseline. The fixture baseline keeps scores only, so leave each case's `questions` empty.

## Judge calibration

**Agreement with human labels: pending.** `apps/api/evals/calibration/human-labels.json` is empty.

To calibrate, have a teacher label a sample of real generated questions (for example from a live report) and add them to that file:

```json
{
  "version": 1,
  "labelSource": "human",
  "labelledBy": "teacher initials or role",
  "items": [
    {
      "id": "ipas-5-sts-1",
      "subject": "ipas",
      "grade": 5,
      "topics": ["Bab 3: Harmoni dalam Ekosistem"],
      "question": {
        "_tag": "mcq_single",
        "number": 1,
        "text": "Hewan manakah yang termasuk herbivora?",
        "topic": "Bab 3: Harmoni dalam Ekosistem",
        "difficulty": "mudah",
        "options": { "a": "Rusa", "b": "Harimau", "c": "Elang", "d": "Ular" },
        "correct": "a"
      },
      "labels": { "grounding": true, "gradeFit": true, "distractors": true, "clarity": true }
    }
  ]
}
```

The item above only illustrates the format. Use `"labelSource": "synthetic"` for anything a person did not label. `question` has the same shape as in a report. Optional fields are `material` (source text, defaults to the Bab text) and `judge` (stored verdicts for offline scoring). Include both passing and failing items for each criterion.

```bash
# Paid. Asks the judge to rate the sample.
pnpm --filter @teacher-exam/api eval:calibrate --live --confirm-spend --max-cost-usd 0.5 \
  --out docs/qa/reports

# Free. Uses `judge` verdicts already stored in the sample.
pnpm --filter @teacher-exam/api eval:calibrate --sample path/to/sample.json
```

The result gives raw agreement and Cohen's kappa per criterion, plus each disagreement. Kappa is `null` when both raters used a single category.

## Legacy scripts

`qa:phase1` and `qa:samples` are legacy and print a notice when run. Use this suite instead.
