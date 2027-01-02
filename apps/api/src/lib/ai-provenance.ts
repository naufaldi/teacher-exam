import {
  type ExamSubject,
  type ExamType,
  RegenerateDirectionSchema,
  resolveExamSubjectLabel
} from "@teacher-exam/shared"
import { createHash } from "node:crypto"
import { convertGeneratedToQuestion, makeFakeQuestionShape } from "./ai-generate-mappers"
import { answerKeyPrompt } from "./answer-key-check"
import {
  DEFAULT_DISCUSSION_MODEL,
  DEFAULT_MINIMAX_DISCUSSION_MODEL,
  DEFAULT_OPENAI_DISCUSSION_MODEL
} from "./effect-ai/constants"
import type { TokenUsage } from "./effect-ai/logging"
import { EXAM_TYPE_PROFILE, resolveComposition, resolveDifficultyDist } from "./exam-type-profile"
import { planGeneration } from "./generation-plan"
import { describeAiConfig, readAiProvider } from "./production-ai-config"
import { buildExamPrompt, type BuildPromptInput, buildRegeneratePrompt, type BuiltPrompt } from "./prompt"

const SUBJECTS: ReadonlyArray<ExamSubject> = [
  "bahasa_indonesia",
  "pendidikan_pancasila",
  "ipas",
  "bahasa_inggris",
  "matematika"
]

interface ModelPrice {
  readonly input: number
  readonly cachedInput: number
  readonly output: number
}

const PRICES: Readonly<Record<string, { readonly short: ModelPrice; readonly long: ModelPrice }>> = {
  "gpt-6-luna": {
    short: { input: 0.1, cachedInput: 0.01, output: 0.5 },
    long: { input: 0.2, cachedInput: 0.02, output: 0.75 }
  }
}
const LONG_PROMPT_TOKENS = 272_000

let cachedVersion: string | undefined

/** Short stable hash of rendered prompts. */
export function fingerprintPrompts(prompts: ReadonlyArray<BuiltPrompt>): string {
  return createHash("sha256").update(JSON.stringify(prompts)).digest("hex").slice(0, 12)
}

function referencePrompts(): Array<BuiltPrompt> {
  const examTypes = Object.keys(EXAM_TYPE_PROFILE) as Array<ExamType>
  const prompts: Array<BuiltPrompt> = []
  const original = convertGeneratedToQuestion(makeFakeQuestionShape(1), {
    id: "q",
    examId: "e",
    number: 1,
    status: "pending",
    createdAt: new Date(0)
  })
  const types = ["mcq_single", "mcq_multi", "true_false"] as const
  SUBJECTS.forEach((examSubject, index) => {
    const examType = examTypes[index % examTypes.length] ?? "formatif"
    const shared = {
      examSubject,
      subjectLabel: resolveExamSubjectLabel({ subject: examSubject }),
      grade: index + 1,
      curriculumText: "## Bab 1: Materi\nIsi materi."
    }
    prompts.push(
      buildExamPrompt({
        ...shared,
        examType,
        difficulty: "campuran",
        topics: ["Bab 1: Materi", "Topik bebas"],
        totalSoal: 10,
        composition: resolveComposition(examType, 10),
        sourceMode: index % 2 === 0 ? "default" : "combine",
        classContext: "Konteks kelas",
        exampleQuestions: "Contoh soal"
      }),
      buildRegeneratePrompt({
        ...shared,
        examType,
        topic: "Bab 1: Materi",
        difficulty: "sedang",
        siblingTexts: ["Soal lain"],
        type: types[index % types.length],
        original,
        direction: RegenerateDirectionSchema.literals[index],
        classContext: "Konteks kelas",
        hint: "Petunjuk"
      })
    )
  })
  const pdfExam: BuildPromptInput = {
    examType: "formatif",
    difficulty: "sedang",
    subjectLabel: "Mata Pelajaran",
    grade: 6,
    topics: ["Topik"],
    totalSoal: 5,
    curriculumText: "Isi materi.",
    sourceMode: "pdf_guru"
  }
  const plan = planGeneration({
    composition: resolveComposition("formatif", 5),
    difficultyDist: resolveDifficultyDist("formatif", "sedang", 5),
    topics: pdfExam.topics
  })
  prompts.push(
    buildExamPrompt(pdfExam),
    buildExamPrompt({ ...pdfExam, pdfAttached: true }),
    buildExamPrompt({ ...pdfExam, totalSoal: 2, plan: plan.slice(0, 2), avoidTexts: ["Soal lain"] }),
    buildRegeneratePrompt({
      grade: 6,
      subjectLabel: "Mata Pelajaran",
      topic: "Topik",
      difficulty: "sedang",
      siblingTexts: [],
      curriculumText: "Topik",
      sourceMode: "topic"
    }),
    answerKeyPrompt({ subject: "Mata Pelajaran", grade: 6, material: "Isi materi." }, [original])
  )
  return prompts
}

/** Fingerprint of the generation prompts, computed from fixed reference inputs so any prompt change gets a new version. */
export function promptVersion(): string {
  cachedVersion ??= fingerprintPrompts(referencePrompts())
  return cachedVersion
}

/** Model that serves generation for the configured provider. */
export function configuredGenerationModel(env: NodeJS.ProcessEnv = process.env, pdfAttached = false): string {
  const { model, provider } = describeAiConfig(env)
  return provider === "minimax" && pdfAttached
    ? describeAiConfig({ ...env, AI_PROVIDER: "anthropic" }).model
    : model
}

/** Model that serves validation and the answer-key check for the configured provider. */
export function configuredValidationModel(env: NodeJS.ProcessEnv = process.env): string {
  const defaults = {
    openai: DEFAULT_OPENAI_DISCUSSION_MODEL,
    anthropic: DEFAULT_DISCUSSION_MODEL,
    minimax: DEFAULT_MINIMAX_DISCUSSION_MODEL
  }
  return env["AI_DISCUSSION_MODEL"]?.trim() || defaults[readAiProvider(env)]
}

/** Estimated USD cost of one call at standard list prices, or undefined when the model has no known price. */
export function estimateCostUsd(model: string, usage: TokenUsage): number | undefined {
  const prices = PRICES[model]
  if (prices === undefined) return undefined
  const input = usage.inputTokens ?? 0
  const cached = Math.min(usage.cachedInputTokens ?? 0, input)
  const price = input > LONG_PROMPT_TOKENS ? prices.long : prices.short
  return ((input - cached) * price.input + cached * price.cachedInput + (usage.outputTokens ?? 0) * price.output) /
    1_000_000
}
