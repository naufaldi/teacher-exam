import { AnswerKeyCheckModeSchema } from "@teacher-exam/shared"
import { Cause, Effect, Exit, Option, Schema } from "effect"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { configuredGenerationModel, configuredValidationModel, promptVersion } from "../src/lib/ai-provenance"
import { assertAiProviderReady } from "../src/lib/production-ai-config"
import { createDefaultAiService } from "../src/services/AiService"
import { calibrate, loadSample } from "./calibration"
import { type Dataset, type EvalCase, loadDataset } from "./dataset"
import { attempt, type EvalError, evalError, readJson } from "./errors"
import { type Generate, type GeneratorOptions, makeGenerator } from "./generate"
import { makeHttpComplete } from "./judge"
import { buildReport, compareReports, renderMarkdown, type Report, ReportSchema } from "./report"
import { runEval } from "./runner"
import { EvalQuestionSchema } from "./scorers"
import { makeMeter, makePricing, type Meter, parsePrices, summarizeUsage } from "./usage"

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
export const FIXTURE_BASELINE = fromRoot("docs/qa/generation-evals-baseline-fixture.json")
export const LIVE_BASELINE = fromRoot("docs/qa/generation-evals-baseline-live.json")

export const FixturesSchema = Schema.Struct({
  source: Schema.Literal("offline-fixture"),
  note: Schema.String,
  datasetVersion: Schema.String,
  outputs: Schema.Record({ key: Schema.String, value: Schema.Array(EvalQuestionSchema) })
})

export interface CliDeps {
  readonly fetch: typeof fetch
  readonly generator: (options: GeneratorOptions) => Generate
  readonly log: (line: string) => void
}

const defaultDeps: Omit<CliDeps, "fetch"> = {
  generator: (options) => makeGenerator(createDefaultAiService(), options),
  log: (line) => process.stdout.write(`${line}\n`)
}

const USAGE = `Usage:
  eval:offline [--baseline <file>] [--out <dir>]
  eval:live --confirm-spend --limit <n|all> --max-cost-usd <usd> [--judge-model <m>] [--price <m>=<in>,<out>]
            [--answer-key-check <off|sampled|always>] [--replace] [--total-soal <5-50>]
            [--baseline <file>] [--record-baseline <file>] [--out <dir>]
  eval:calibrate [--sample <file>] [--live --confirm-spend --max-cost-usd <usd>] [--judge-model <m>] [--out <dir>]`

const parse = (argv: ReadonlyArray<string>) =>
  attempt(USAGE, () =>
    parseArgs({
      args: argv.filter((a) => a !== "--"),
      allowPositionals: true,
      options: {
        "confirm-spend": { type: "boolean" },
        live: { type: "boolean" },
        limit: { type: "string" },
        "max-cost-usd": { type: "string" },
        "judge-model": { type: "string" },
        "answer-key-check": { type: "string" },
        replace: { type: "boolean" },
        "total-soal": { type: "string" },
        price: { type: "string", multiple: true },
        baseline: { type: "string" },
        "record-baseline": { type: "string" },
        sample: { type: "string" },
        out: { type: "string" }
      }
    }))
type Flags = Effect.Effect.Success<ReturnType<typeof parse>>["values"]

const writeJson = (path: string, value: unknown) =>
  attempt(`Cannot write ${path}`, () => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(value, null, 2) + "\n")
  })

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-")

const writeReport = (dir: string, report: Report, baseline: Report, log: CliDeps["log"]) =>
  Effect.gen(function*() {
    const full = { ...report, comparison: compareReports(report, baseline) }
    const base = join(dir, `${report.source}-${stamp()}`)
    yield* writeJson(`${base}.json`, full)
    const markdown = renderMarkdown(full)
    yield* attempt(`Cannot write ${base}.md`, () => writeFileSync(`${base}.md`, markdown))
    log(markdown.split("## Issues")[0] ?? markdown)
    log(`Wrote ${base}.json and ${base}.md`)
  })

/** Checks the spend guards and prepares a metered judge client. */
const openLive = (flags: Flags, env: NodeJS.ProcessEnv, deps: CliDeps, models: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    if (flags["confirm-spend"] !== true) return yield* evalError(`Live runs cost money. Add --confirm-spend.\n${USAGE}`)
    if (env["CI"]) return yield* evalError("Live eval runs are manual only and refuse to run in CI.")
    const limitUsd = Number(flags["max-cost-usd"])
    if (!(Number.isFinite(limitUsd) && limitUsd > 0)) return yield* evalError("Pass a positive --max-cost-usd.")
    yield* attempt("AI provider", () => assertAiProviderReady(env))
    const judgeModel = flags["judge-model"] ?? configuredGenerationModel(env)
    const pricing = yield* makePricing([...models, judgeModel], yield* parsePrices(flags.price ?? []))
    const meter = makeMeter({ pricing, limitUsd, fallbackModel: models[0] ?? judgeModel })
    const judge = yield* makeHttpComplete(env, judgeModel, meter.wrap(deps.fetch))
    return { judge, judgeModel, meter }
  })

const withGlobalMeter = <A>(meter: Meter, inner: typeof fetch, effect: Effect.Effect<A>): Effect.Effect<A> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const original = globalThis.fetch
      globalThis.fetch = meter.wrap(inner)
      return original
    }),
    () => effect,
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original
      })
  )

const resized = ({ composition: _, ...c }: EvalCase, totalSoal: number): EvalCase => ({ ...c, totalSoal })
const resize = ({ cases: [head, ...rest], version }: Dataset, totalSoal: number): Dataset => ({
  version,
  cases: [resized(head, totalSoal), ...rest.map((c) => resized(c, totalSoal))]
})

/** Scores the stored synthetic outputs; no model is called. */
export const runOffline = Effect.gen(function*() {
  const dataset = yield* loadDataset()
  const fixtures = yield* readJson(new URL("./fixtures/outputs.json", import.meta.url), FixturesSchema)
  if (fixtures.datasetVersion !== dataset.version) return yield* evalError("Fixtures are for another dataset version")
  return yield* runEval({
    dataset,
    limit: dataset.cases.length,
    generate: (c) => {
      const questions = fixtures.outputs[c.id]
      return Effect.succeed(questions === undefined ? { questions: [], error: "No fixture" } : { questions })
    }
  })
})

const program = (argv: ReadonlyArray<string>, env: NodeJS.ProcessEnv, deps: CliDeps): Effect.Effect<void, EvalError> =>
  Effect.gen(function*() {
    const { positionals, values: flags } = yield* parse(argv)
    const path = (p: string) => resolve(env["INIT_CWD"] ?? process.cwd(), p)
    const out = flags.out === undefined ? fromRoot("apps/api/evals/runs") : path(flags.out)
    const baselinePath = (fallback: string) => flags.baseline === undefined ? fallback : path(flags.baseline)

    switch (positionals[0]) {
      case "offline": {
        const baseline = yield* readJson(baselinePath(FIXTURE_BASELINE), ReportSchema)
        const report = buildReport(
          {
            source: "offline-fixture",
            note: "Scored from synthetic fixture outputs. This is not model output.",
            model: "none (synthetic fixtures)",
            judgeModel: null,
            promptVersion: promptVersion()
          },
          yield* runOffline
        )
        return yield* writeReport(out, report, baseline, deps.log)
      }
      case "live": {
        const check = Option.getOrUndefined(
          Schema.decodeUnknownOption(AnswerKeyCheckModeSchema)(flags["answer-key-check"] ?? "off")
        )
        if (check === undefined) return yield* evalError("Pass --answer-key-check off, sampled or always.")
        const size = flags["total-soal"] === undefined ? undefined : Number(flags["total-soal"])
        if (size !== undefined && !(Number.isInteger(size) && size >= 5 && size <= 50)) {
          return yield* evalError("Pass --total-soal between 5 and 50.")
        }
        const loaded = yield* loadDataset()
        const dataset = size === undefined ? loaded : resize(loaded, size)
        const total = dataset.cases.length
        const limit = flags.limit === "all" ? total : Number(flags.limit)
        if (flags["confirm-spend"] === true && !(Number.isInteger(limit) && limit > 0)) {
          return yield* evalError("Pass --limit <n|all>.")
        }
        const attachesPdf = dataset.cases.slice(0, limit).some((c) => c.pdf?.attachPdf === true)
        const [model, ...pdfModels] = yield* attempt("AI provider", () =>
          [
            configuredGenerationModel(env),
            ...(attachesPdf ? [configuredGenerationModel(env, true)] : []),
            ...(check !== "off" ? [configuredValidationModel(env)] : [])
          ] as const)
        const { judge, judgeModel, meter } = yield* openLive(flags, env, deps, [model, ...pdfModels])
        const record = flags["record-baseline"] === undefined ? undefined : path(flags["record-baseline"])
        if (record !== undefined && limit < total) {
          return yield* evalError("Recording a baseline needs all cases. Pass --limit all.")
        }
        const baseline = yield* readJson(
          baselinePath(existsSync(LIVE_BASELINE) ? LIVE_BASELINE : FIXTURE_BASELINE),
          ReportSchema
        )
        const generate = yield* attempt("AI service", () =>
          deps.generator({
            answerKeyCheck: check,
            replace: flags.replace === true,
            stage: (stage) => meter.stage(undefined, stage)
          }))
        const run = yield* withGlobalMeter(
          meter,
          deps.fetch,
          runEval({
            dataset,
            limit,
            generate,
            judge,
            meter,
            onCase: (c) => deps.log(`${c.id}: $${c.usage.costUsd.toFixed(4)}${c.error ? ` ${c.error}` : ""}`)
          })
        )
        const settings = [
          check !== "off" && `answer-key check: ${check}`,
          flags.replace === true && "one replacement per case",
          size !== undefined && `${size} questions per case`,
          env["AI_PARALLEL_GENERATION"] === "1" && "parallel generation"
        ].filter((s) => typeof s === "string")
        const note = [
          judgeModel === model
            ? "The judge uses the same model as the generator, so judged scores may be optimistic."
            : "",
          settings.length > 0 ? `Settings: ${settings.join(", ")}.` : ""
        ].filter((s) => s !== "").join(" ")
        const report = buildReport({ source: "live", note, model, judgeModel, promptVersion: promptVersion() }, run)
        yield* writeReport(out, report, baseline, deps.log)
        if (run.cases.length < run.plannedCases) return yield* evalError(`Run stopped early: ${run.stopReason}`)
        if (run.cases.every((c) => c.questions.length === 0)) {
          return yield* evalError("Every case failed to generate questions. See the report.")
        }
        if (record !== undefined) {
          if (run.cases.some((c) => c.error !== undefined)) {
            return yield* evalError("Baseline not recorded because some cases had errors.")
          }
          yield* writeJson(record, report)
          deps.log(`Recorded baseline at ${record}`)
        }
        return
      }
      case "calibrate": {
        const sample = yield* loadSample(flags.sample === undefined ? undefined : path(flags.sample))
        let result: object
        if (flags.live === true) {
          const { judge, judgeModel, meter } = yield* openLive(
            flags,
            env,
            deps,
            []
          )
          meter.stage("calibration", "rubric")
          result = { judgeModel, ...(yield* calibrate(sample, judge)), usage: summarizeUsage(meter.calls) }
        } else {
          result = yield* calibrate(sample)
        }
        const file = join(out, `calibration-${stamp()}.json`)
        yield* writeJson(file, result)
        deps.log(JSON.stringify(result, null, 2))
        deps.log(`Wrote ${file}`)
        return
      }
      default:
        return yield* evalError(USAGE)
    }
  })

/** Command-line entry for the eval suite. */
export async function main(
  argv: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv = process.env,
  deps: CliDeps = { ...defaultDeps, fetch: globalThis.fetch }
): Promise<void> {
  const exit = await Effect.runPromiseExit(program(argv, env, deps))
  if (Exit.isSuccess(exit)) return
  const error = Cause.squash(exit.cause)
  throw error instanceof Error ? error : new Error(String(error))
}
