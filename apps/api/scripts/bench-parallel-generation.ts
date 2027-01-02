import type { AnswerKeyCheckMode } from "@teacher-exam/shared"
import { Duration, Effect } from "effect"
import { readFileSync } from "node:fs"
import { examParams, fakeExamReply } from "../src/__test__/fake-exam-ai"
import { selectChosenBabText } from "../src/curriculum/bab-index"
import { listBabTopicsFromMarkdown } from "../src/curriculum/parse-bab"
import { convertGeneratedToQuestion } from "../src/lib/ai-generate-mappers"
import { checkAnswerKeys } from "../src/lib/answer-key-check"
import { resolveDifficultyDist } from "../src/lib/exam-type-profile"
import { generateQuestions } from "../src/lib/generate-questions"
import { planGeneration, splitGenerationPlan } from "../src/lib/generation-plan"
import { checkSheetQuality } from "../src/lib/question-quality-checks"
import { type AiService, createDefaultAiService, type GenerateRawInput } from "../src/services/AiService"

const live = process.argv.includes("--live")
const runs = Number(process.argv.find((arg) => arg.startsWith("--runs="))?.slice(7) ?? (live ? 3 : 20))
const SCALE = 1000
const FIXED_S = 5
const PER_QUESTION_S = 4.5
const PER_CHECKED_S = 1.5
const SIMULATED_POOL = 400

const corpus = readFileSync(new URL("../src/curriculum/md/ipas-kelas-5.md", import.meta.url), "utf8")
const topics = listBabTopicsFromMarkdown(corpus).slice(0, 4).map((bab) => bab.label)
const curriculumText = selectChosenBabText(corpus, topics)

let seed = 42
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const usage = { calls: 0, input: 0, output: 0 }

function simulatedReply(input: GenerateRawInput): { text: string; seconds: number } {
  if (input.plainText === true) {
    const asked = JSON.parse(input.user) as Array<{ number: number }>
    return {
      text: JSON.stringify({ answers: asked.map(({ number }) => ({ number, answer: "a" })) }),
      seconds: FIXED_S + asked.length * PER_CHECKED_S
    }
  }
  const picked = new Set<number>()
  const questions = fakeExamReply(input.user).map((question) => {
    let pick = Math.floor(random() * SIMULATED_POOL)
    while (picked.has(pick)) pick = (pick + 1) % SIMULATED_POOL
    picked.add(pick)
    return {
      ...question,
      text: `Pertanyaan tentang konsep ${pick} dalam kehidupan sehari-hari`,
      option_a: `alfa ${pick}`,
      option_b: `beta ${pick}`,
      option_c: `gama ${pick}`,
      option_d: `delta ${pick}`,
      correct_answer: "a"
    }
  })
  return { text: JSON.stringify({ questions }), seconds: FIXED_S + examParams(input.user).jumlah_soal * PER_QUESTION_S }
}

const simulated = {
  generateRaw: (input: GenerateRawInput) =>
    Effect.suspend(() => {
      const { seconds, text } = simulatedReply(input)
      usage.calls++
      usage.input += Math.round((input.system.length + input.user.length) / 4)
      usage.output += Math.round(text.length / 4)
      return Effect.as(Effect.sleep(Duration.millis((seconds * (0.8 + random() * 0.4) * 1000) / SCALE)), text)
    })
} as unknown as AiService

function liveService(): AiService {
  const original = globalThis.fetch
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    const response = await original(...args)
    const body = await response.clone().json().catch(() => ({})) as {
      usage?: { input_tokens?: number; output_tokens?: number }
    }
    usage.calls++
    usage.input += body.usage?.input_tokens ?? 0
    usage.output += body.usage?.output_tokens ?? 0
    return response
  }) as typeof fetch
  return createDefaultAiService()
}

const ai = live ? liveService() : simulated

const percentile = (values: Array<number>, p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(p * values.length) - 1)] ?? 0

async function measure(totalSoal: number, parallel: boolean, answerKeyCheck: AnswerKeyCheckMode) {
  Object.assign(usage, { calls: 0, input: 0, output: 0 })
  const spec = {
    composition: { mcqSingle: totalSoal, mcqMulti: 0, trueFalse: 0 },
    difficultyDist: resolveDifficultyDist("formatif", "campuran", totalSoal),
    topics
  }
  const latencies: Array<number> = []
  let duplicates = 0
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    const sheet = await Effect.runPromise(generateQuestions({
      aiService: ai,
      prompt: {
        examType: "formatif",
        difficulty: "campuran",
        examSubject: "ipas",
        subjectLabel: "IPAS",
        grade: 5,
        topics,
        totalSoal,
        composition: spec.composition,
        curriculumText,
        sourceMode: "default"
      },
      parts: splitGenerationPlan(planGeneration(spec), { enabled: parallel, pdfAttached: false }),
      figures: false,
      validateLatex: false,
      deadline: Date.now() + 600_000
    }))
    const questions = [...sheet.accepted.values()].map(({ latex, question }) =>
      convertGeneratedToQuestion(question, {
        id: String(question.number),
        examId: "bench",
        number: question.number,
        status: "pending",
        createdAt: new Date()
      }, latex)
    )
    await Effect.runPromise(
      checkAnswerKeys(ai, { subject: "IPAS", grade: 5, material: curriculumText }, questions, answerKeyCheck)
    )
    latencies.push(((performance.now() - start) / 1000) * (live ? 1 : SCALE))
    duplicates += [...checkSheetQuality(questions, spec).values()].flat().filter((f) => f.code === "near_duplicate")
      .length
  }
  return {
    provider: live ? "live" : "simulated",
    totalSoal,
    parallel,
    answerKeyCheck,
    runs,
    medianS: Math.round(percentile(latencies, 0.5)),
    p95S: Math.round(percentile(latencies, 0.95)),
    calls: usage.calls / runs,
    inputTokens: Math.round(usage.input / runs),
    outputTokens: Math.round(usage.output / runs),
    duplicatePct: Math.round((duplicates / (runs * totalSoal)) * 1000) / 10
  }
}

for (const total of [20, 40]) {
  for (const parallel of [false, true]) console.log(JSON.stringify(await measure(total, parallel, "off")))
}
for (const mode of ["sampled", "always"] as const) console.log(JSON.stringify(await measure(20, false, mode)))
