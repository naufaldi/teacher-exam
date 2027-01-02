import {
  type QualityFinding,
  type QualityFindingCode,
  QualityFindingCodeSchema,
  type Question
} from "@teacher-exam/shared"
import { Match } from "effect"
import { type SheetSpec, typeCounts } from "./generation-plan"

export type SheetFindings = Map<number, Array<QualityFinding>>

const MAX_MIX_FLAGS = 3
const NEAR_DUPLICATE_SIMILARITY = 0.85
const MIN_TOKENS_FOR_FUZZY = 6

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim()
}

function tokens(text: string): Array<string> {
  return normalize(text).match(/[\p{L}\p{N}]+/gu) ?? []
}

function content(question: Question): { stem: string; key: string; choices: Array<string> } {
  return Match.value(question).pipe(
    Match.tag("mcq_single", (q) => ({
      stem: q.text,
      key: normalize(q.options[q.correct]),
      choices: Object.values(q.options)
    })),
    Match.tag("mcq_multi", (q) => ({
      stem: q.text,
      key: q.correct.map((letter) => normalize(q.options[letter])).sort().join("|"),
      choices: Object.values(q.options)
    })),
    Match.tag("true_false", (q) => ({
      stem: q.statements.map((s) => s.text).join(" "),
      key: q.statements.map((s) => String(s.answer)).join("|"),
      choices: q.statements.map((s) => s.text)
    })),
    Match.exhaustive
  )
}

function isNearDuplicate(a: Question, b: Question): boolean {
  const left = content(a)
  const right = content(b)
  if (left.key !== right.key) return false
  const leftTokens = tokens(left.stem)
  const rightTokens = tokens(right.stem)
  if (leftTokens.join(" ") === rightTokens.join(" ")) return true
  if (Math.min(leftTokens.length, rightTokens.length) < MIN_TOKENS_FOR_FUZZY) return false
  const numbers = (list: Array<string>) => list.filter((token) => /\d/.test(token)).join(" ")
  if (numbers(leftTokens) !== numbers(rightTokens)) return false
  const leftSet = new Set(leftTokens)
  const rightSet = new Set(rightTokens)
  const shared = [...leftSet].filter((token) => rightSet.has(token)).length
  return shared / (leftSet.size + rightSet.size - shared) >= NEAR_DUPLICATE_SIMILARITY
}

/** Checks one question on its own and against earlier questions on the sheet. */
export function checkReplacementQuality(question: Question, others: ReadonlyArray<Question>): Array<QualityFinding> {
  const findings: Array<QualityFinding> = []
  if (question.validationStatus === "needs_review" && question.validationReason) {
    for (const message of question.validationReason.split("\n").filter((line) => line.trim() !== "")) {
      findings.push({ code: message.startsWith("LaTeX") ? "invalid_latex" : "figure_mismatch", message })
    }
  }
  const choices = content(question).choices.map((choice) => normalize(choice))
  if (new Set(choices).size < choices.length) {
    findings.push({ code: "duplicate_options", message: "Ada pilihan jawaban atau pernyataan yang sama." })
  }
  const twin = others.find((other) => other.generationFailed !== true && isNearDuplicate(question, other))
  if (twin !== undefined) {
    findings.push({ code: "near_duplicate", message: `Soal ini sangat mirip dengan soal nomor ${twin.number}.` })
  }
  return findings
}

function topicKey(topic: string): string {
  const bab = /^bab\s+(\d+)/i.exec(topic.trim())
  return bab ? `bab ${bab[1]}` : tokens(topic).join(" ")
}

function matchTopic(topic: string | null, topics: ReadonlyArray<string>): string | undefined {
  const key = topicKey((topic ?? "").replace(/^\s*\d+[.)]\s+/, ""))
  if (key === "") return undefined
  const title = (value: string) => tokens(value.replace(/^bab\s+\d+:?/i, "")).join(" ")
  return topics.find((candidate) => topicKey(candidate) === key) ??
    topics.find((candidate) => {
      const name = title(candidate)
      return name !== "" && (name.includes(key) || key.includes(name))
    })
}

/** Lowercase question-type names used in prompts and findings. */
export const TYPE_LABELS: Record<string, string> = {
  mcq_single: "pilihan ganda",
  mcq_multi: "pilihan ganda kompleks",
  true_false: "benar/salah"
}

/** Runs the deterministic quality checks over a generated sheet; surplus at `chosenDifficulty` is allowed. */
export function checkSheetQuality(
  questions: ReadonlyArray<Question>,
  spec: SheetSpec & { chosenDifficulty?: string }
): SheetFindings {
  const findings: SheetFindings = new Map()
  const add = (question: Question, code: QualityFindingCode, message: string) => {
    findings.set(question.number, [...(findings.get(question.number) ?? []), { code, message }])
  }
  const live = questions.filter((q) => q.generationFailed !== true)
  live.forEach((question, index) => {
    const own = checkReplacementQuality(question, live.slice(0, index))
    if (own.length > 0) findings.set(question.number, own)
  })

  for (const [type, wanted] of Object.entries(typeCounts(spec.composition))) {
    const actual = live.filter((q) => q._tag === type)
    for (const extra of actual.slice(wanted)) {
      add(extra, "type_mix", `Jumlah soal ${TYPE_LABELS[type]} melebihi permintaan (${actual.length} dari ${wanted}).`)
    }
  }

  const tolerance = Math.max(2, Math.ceil(questions.length * 0.15))
  for (const [level, wanted] of Object.entries(spec.difficultyDist)) {
    const actual = live.filter((q) => q.difficulty === level)
    const excess = actual.length - wanted
    if (excess <= tolerance || level === spec.chosenDifficulty) continue
    for (const extra of actual.slice(-Math.min(excess, MAX_MIX_FLAGS))) {
      add(extra, "difficulty_mix", `Soal ${level} terlalu banyak (${actual.length}, target ${wanted}).`)
    }
  }

  const topics = [...new Set(spec.topics)]
  if (topics.length > 1 && live.length >= topics.length) {
    const byTopic = new Map<string, Array<Question>>()
    for (const question of live) {
      const topic = matchTopic(question.topic, topics)
      if (topic !== undefined) byTopic.set(topic, [...(byTopic.get(topic) ?? []), question])
    }
    const matched = [...byTopic.values()].reduce((sum, list) => sum + list.length, 0)
    if (matched >= live.length * 0.8) {
      for (const missing of topics.filter((topic) => !byTopic.has(topic)).slice(0, MAX_MIX_FLAGS)) {
        const largest = [...byTopic.values()].sort((a, b) => b.length - a.length)[0]
        const extra = largest !== undefined && largest.length > 1 ? largest.pop() : undefined
        if (extra !== undefined) add(extra, "topic_coverage", `Topik "${missing}" belum terwakili di lembar ini.`)
      }
    }
  }

  const singles = live.filter((q) => q._tag === "mcq_single")
  if (singles.length >= 8) {
    for (const letter of ["a", "b", "c", "d"]) {
      const keyed = singles.filter((q) => q.correct === letter)
      if (keyed.length <= singles.length * 0.6) continue
      for (const extra of keyed.slice(-MAX_MIX_FLAGS)) {
        add(
          extra,
          "answer_balance",
          `Kunci jawaban terlalu sering di ${letter.toUpperCase()} (${keyed.length} dari ${singles.length} soal).`
        )
      }
    }
  }
  return findings
}

/** Share of questions passing each check, from 0 to 1, for tracing and evals. */
export function qualityScores(findings: SheetFindings, total: number): Record<string, number> {
  const share = (flagged: number) => total === 0 ? 1 : Math.round((1 - flagged / total) * 1000) / 1000
  const lists = [...findings.values()]
  return {
    overall: share(lists.length),
    ...Object.fromEntries(
      QualityFindingCodeSchema.literals.map((code) => [
        code,
        share(lists.filter((list) => list.some((f) => f.code === code)).length)
      ])
    )
  }
}

/** Attaches findings and holds the question for review. */
export function applyQualityFindings(
  question: Question,
  findings: ReadonlyArray<QualityFinding> | undefined
): Question {
  if (findings === undefined || findings.length === 0) return question
  return {
    ...question,
    status: "pending",
    validationStatus: "needs_review",
    validationReason: findings.map((f) => f.message).join("\n"),
    qualityFindings: [...findings]
  }
}
