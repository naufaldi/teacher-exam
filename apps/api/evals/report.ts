import { Schema } from "effect"
import { type CaseResult, CaseResultSchema, type EvalRun, METRICS, ScoresSchema } from "./runner"
import type { Scores } from "./scorers"
import { CallSchema, summarizeUsage, UsageSummarySchema } from "./usage"

const SourceSchema = Schema.Literal("live", "offline-fixture")

const ComparisonSchema = Schema.Struct({
  baseline: Schema.Struct({
    source: SourceSchema,
    model: Schema.String,
    promptVersion: Schema.String,
    createdAt: Schema.String
  }),
  sharedCases: Schema.Int,
  metrics: ScoresSchema,
  deltas: ScoresSchema,
  costUsdDelta: Schema.Number,
  warnings: Schema.Array(Schema.String)
})
export type Comparison = typeof ComparisonSchema.Type

export const ReportSchema = Schema.Struct({
  source: SourceSchema,
  note: Schema.String,
  createdAt: Schema.String,
  datasetVersion: Schema.String,
  model: Schema.String,
  judgeModel: Schema.NullOr(Schema.String),
  promptVersion: Schema.String,
  plannedCases: Schema.Int,
  stopReason: Schema.NullOr(Schema.String),
  metrics: ScoresSchema,
  usage: UsageSummarySchema,
  comparison: Schema.optional(ComparisonSchema),
  cases: Schema.Array(CaseResultSchema),
  calls: Schema.Array(CallSchema)
})
export type Report = typeof ReportSchema.Type
export type ReportMeta = Pick<Report, "source" | "note" | "model" | "judgeModel" | "promptVersion">

const round = (x: number) => Math.round(x * 10_000) / 10_000

function mean(values: ReadonlyArray<number>): number | null {
  return values.length === 0 ? null : round(values.reduce((a, b) => a + b, 0) / values.length)
}

/** Mean of each metric over the cases where it applies. */
export function aggregate(cases: ReadonlyArray<CaseResult>): Scores {
  return Object.fromEntries(METRICS.map((m) => [m, mean(cases.flatMap((c) => c.scores[m] ?? []))]))
}

export function buildReport(meta: ReportMeta, run: EvalRun, createdAt = new Date().toISOString()): Report {
  return {
    ...meta,
    createdAt,
    datasetVersion: run.datasetVersion,
    plannedCases: run.plannedCases,
    stopReason: run.stopReason,
    metrics: aggregate(run.cases),
    usage: summarizeUsage(run.calls),
    cases: run.cases,
    calls: run.calls
  }
}

/** Compares a run with a baseline over the cases both scored for each metric. */
export function compareReports(run: Report, baseline: Report): Comparison {
  const before = new Map(baseline.cases.map((c) => [c.id, c]))
  const pairs = run.cases.flatMap((c) => {
    const b = before.get(c.id)
    return b === undefined ? [] : [{ now: c, then: b }]
  })
  const metrics: Record<string, number | null> = {}
  const deltas: Record<string, number | null> = {}
  for (const m of METRICS) {
    const both = pairs.flatMap(({ now, then }) => {
      const a = now.scores[m] ?? null
      const b = then.scores[m] ?? null
      return a === null || b === null ? [] : [[a, b] as const]
    })
    metrics[m] = mean(both.map(([, b]) => b))
    deltas[m] = mean(both.map(([a, b]) => a - b))
  }
  const warnings = [
    baseline.source !== run.source &&
    `Baseline is ${baseline.source} and this run is ${run.source}; deltas do not measure a model change.`,
    baseline.datasetVersion !== run.datasetVersion &&
    `Different dataset versions (${baseline.datasetVersion} vs ${run.datasetVersion}).`,
    baseline.model !== run.model && `Model changed: ${baseline.model} -> ${run.model}.`,
    baseline.judgeModel !== run.judgeModel && `Judge model changed: ${baseline.judgeModel} -> ${run.judgeModel}.`,
    baseline.promptVersion !== run.promptVersion &&
    `Prompt version changed: ${baseline.promptVersion} -> ${run.promptVersion}.`,
    pairs.length < run.cases.length && `Only ${pairs.length} of ${run.cases.length} cases are in the baseline.`
  ].filter((w) => typeof w === "string")
  return {
    baseline: {
      source: baseline.source,
      model: baseline.model,
      promptVersion: baseline.promptVersion,
      createdAt: baseline.createdAt
    },
    sharedCases: pairs.length,
    metrics,
    deltas,
    costUsdDelta: pairs.reduce((sum, { now, then }) => sum + now.usage.costUsd - then.usage.costUsd, 0),
    warnings
  }
}

const fmt = (x: number | null | undefined) => x == null ? "n/a" : x.toFixed(3)
const signed = (x: number | null | undefined) => x == null ? "n/a" : `${x > 0 ? "+" : ""}${x.toFixed(3)}`
const usd = (x: number) => `$${x.toFixed(4)}`

/** Human-readable summary of a report. */
export function renderMarkdown(r: Report): string {
  const cmp = r.comparison
  const lines = [
    `# Generation eval report (${r.source})`,
    "",
    ...(r.note ? [`> ${r.note}`, ""] : []),
    `- Created: ${r.createdAt}`,
    `- Dataset: ${r.datasetVersion}`,
    `- Model: ${r.model}`,
    `- Judge model: ${r.judgeModel ?? "none"}`,
    `- Prompt version: ${r.promptVersion}`,
    `- Cases: ${r.cases.length}/${r.plannedCases}`,
    ...(r.stopReason !== null ? [`- Stopped: ${r.stopReason}`] : []),
    ...(r.cases.some((c) => c.repairRounds !== undefined)
      ? [`- Repair rounds: ${r.cases.reduce((sum, c) => sum + (c.repairRounds ?? 0), 0)}`]
      : []),
    `- Calls: ${r.usage.calls} (${r.usage.failedCalls} failed)`,
    `- Tokens: ${r.usage.inputTokens} input (${r.usage.cachedInputTokens} cached), ${r.usage.outputTokens} output`,
    `- Cost: ${usd(r.usage.costUsd)}`,
    ""
  ]
  if (cmp !== undefined) {
    lines.push(
      `Baseline: ${cmp.baseline.source}, ${cmp.baseline.model}, prompt ${cmp.baseline.promptVersion}, ` +
        `${cmp.sharedCases} shared cases, cost delta ${cmp.costUsdDelta.toFixed(4)} USD`,
      ""
    )
    for (const w of cmp.warnings) lines.push(`- Warning: ${w}`)
    if (cmp.warnings.length > 0) lines.push("")
  }
  lines.push("| Metric | Score | Baseline | Delta |", "|---|---|---|---|")
  for (const m of METRICS) {
    lines.push(`| ${m} | ${fmt(r.metrics[m])} | ${fmt(cmp?.metrics[m])} | ${signed(cmp?.deltas[m])} |`)
  }
  lines.push("", "## Issues", "")
  for (const c of r.cases) {
    if (c.error !== undefined) lines.push(`- ${c.id}: ${c.error}`)
    for (const d of c.disagreements) {
      lines.push(`- ${c.id} #${d.number}: key ${d.key}, blind answer ${d.answered || "(none)"}`)
    }
    for (const v of c.verdicts) {
      const fails = Object.entries(v).filter(([, value]) => value === false).map(([k]) => k)
      if (fails.length > 0) lines.push(`- ${c.id} #${v.number}: failed ${fails.join(", ")} ${v.note ?? ""}`.trimEnd())
    }
  }
  return lines.join("\n") + "\n"
}
