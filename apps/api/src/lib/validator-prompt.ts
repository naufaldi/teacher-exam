import type { Question } from "@teacher-exam/shared"
import { serializeQuestionForPrompt } from "./pembahasan-prompt"
import { phaseRoleCopyForGrade } from "./phase-prompt.js"
import type { BuiltPrompt } from "./prompt"
import {
  completenessBlock,
  goalBlock,
  type GroundingMode,
  groundingSections,
  joinPromptSections,
  outputBlock,
  roleBlock,
  stopRulesBlock,
  structuredJsonOutputBlock,
  successCriteriaBlock,
  verificationBlock
} from "./prompt-blocks.js"

export type { BuiltPrompt }

export interface BuildValidatorInput {
  exam: {
    subject: string
    grade: number
    examType: string
  }
  curriculumText: string
  sourceMode?: GroundingMode | undefined
  questions: ReadonlyArray<Question>
}

const BASIS: Record<GroundingMode, string> = {
  default: "isi bab dan \"Kompetensi yang diuji\" pada korpus di bawah",
  combine: "isi bab dan \"Kompetensi yang diuji\" pada korpus, dengan Materi PDF Guru sebagai konteks tambahan",
  pdf_guru: "isi kutipan PDF materi guru di bawah",
  topic: "topik di bawah dan pengetahuan umum yang sesuai kelas"
}

export function buildValidatorPrompt(input: BuildValidatorInput): BuiltPrompt {
  if (input.questions.length === 0) {
    throw new Error("buildValidatorPrompt: questions must not be empty")
  }

  const questionCount = input.questions.length
  const mode = input.sourceMode ?? "default"

  const system = joinPromptSections([
    roleBlock(
      `Kamu adalah Penjaga Kurikulum untuk soal ulangan SD Kurikulum Merdeka ${
        phaseRoleCopyForGrade(input.exam.grade)
      }. Mata pelajaran: ${input.exam.subject}, kelas ${input.exam.grade}, jenis ujian: ${input.exam.examType}.`
    ),
    goalBlock(`Evaluasi SETIAP soal pada daftar JSON user terhadap ${BASIS[mode]}.`),
    successCriteriaBlock([
      `Satu objek JSON per soal input (${questionCount} entri).`,
      "Field \"status\" hanya valid | needs_review | invalid.",
      "Field \"reason\": 1–2 kalimat singkat Bahasa Indonesia."
    ]),
    structuredJsonOutputBlock("items"),
    ...groundingSections(mode, input.curriculumText, input.exam.grade),
    completenessBlock(questionCount, "soal"),
    outputBlock([
      "Status yang diizinkan (field \"status\"):",
      "- \"valid\" — soal sesuai materi acuan dan level kognitif untuk kelas ini",
      "- \"needs_review\" — ketidaksesuaian minor (mis. level kognitif sedikit tinggi/rendah)",
      "- \"invalid\" — soal keluar topik atau tidak selaras dengan materi acuan",
      ...(input.questions.some((q) => q.figure != null)
        ? ["Jika soal memiliki field \"figure\", nilai juga kesesuaian angka diagram dengan soal dan kunci."]
        : []),
      "",
      "Bentuk setiap objek:",
      "  { \"number\": <int>, \"status\": \"valid\"|\"needs_review\"|\"invalid\", \"reason\": \"...\" }"
    ]),
    verificationBlock([
      "Pastikan jumlah entri sama dengan jumlah soal input.",
      "Pastikan setiap nomor input muncul tepat sekali.",
      "Pastikan status hanya nilai enum yang diizinkan."
    ]),
    stopRulesBlock([
      "Setelah JSON valid, jangan tulis apa pun lagi.",
      "Jangan minta klarifikasi; evaluasi dari materi acuan dan soal yang diberikan."
    ])
  ])

  const user = JSON.stringify(input.questions.map((q) => serializeQuestionForPrompt(q)))

  return { system, user }
}
