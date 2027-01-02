import { type ExamType, phaseForGrade, type Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { buildPembahasanPrompt } from "../pembahasan-prompt"
import { buildExamPrompt, type BuildPromptInput, buildRegeneratePrompt } from "../prompt"
import { buildValidatorPrompt } from "../validator-prompt"

const base: BuildPromptInput = {
  examType: "formatif",
  difficulty: "campuran",
  examSubject: "ipas",
  subjectLabel: "IPAS",
  grade: 4,
  topics: ["Energi"],
  totalSoal: 10,
  curriculumText: "## Bab 1: Energi\n**Kompetensi yang diuji:** menjelaskan energi"
}
const examTypes: ReadonlyArray<ExamType> = ["latihan", "formatif", "sts", "sas", "tka"]
const params = (user: string) => JSON.parse(user.slice(user.indexOf("{")))
const regen = { grade: 4, subjectLabel: "IPAS", topic: "Energi", difficulty: "sedang", siblingTexts: [] }

const question = {
  _tag: "mcq_single",
  id: "q",
  examId: "e",
  number: 1,
  text: "Berapa luas lingkaran?",
  topic: "Lingkaran",
  difficulty: "sedang",
  status: "pending",
  validationStatus: null,
  validationReason: null,
  createdAt: "",
  options: { a: "154", b: "44", c: "22", d: "7" },
  correct: "a",
  figure: { type: "circle", radius: 7, measure: { kind: "area" } }
} as unknown as Question

describe("consistent prompt rules", () => {
  it.each([1, 2, 3, 4, 5, 6] as const)("mentions only the requested phase and grade for grade %i", (grade) => {
    const exam = { subject: "Bahasa Inggris", grade, examType: "sas" }
    const prompts = [
      ...examTypes.map((examType) =>
        buildExamPrompt({ ...base, grade, examType, examSubject: "bahasa_inggris", subjectLabel: "Bahasa Inggris" })
      ),
      buildRegeneratePrompt({ ...regen, grade, examSubject: "bahasa_inggris", curriculumText: "materi" }),
      buildValidatorPrompt({ exam, curriculumText: "materi", questions: [question] }),
      buildPembahasanPrompt({ exam, questions: [question] })
    ]
    for (const { system, user } of prompts) {
      const text = `${system}\n${user}`
      expect(new Set(text.match(/Fase [ABC]/g) ?? [`Fase ${phaseForGrade(grade)}`])).toEqual(
        new Set([`Fase ${phaseForGrade(grade)}`])
      )
      expect(text).not.toMatch(/kelas \d\s*[–-]\s*\d/i)
      for (const [, found] of text.matchAll(/kelas (\d)/gi)) expect(Number(found)).toBe(grade)
    }
  })

  it.each(["Bahasa Inggris", "bahasa inggris", "B. Inggris", "English"])(
    "applies English rules for label %s",
    (label) => {
      const pdf = { ...base, examSubject: undefined, subjectLabel: label, sourceMode: "pdf_guru" as const }
      expect(buildExamPrompt(pdf).system).toContain("Bahasa Inggris language rules")
      expect(buildRegeneratePrompt({ ...regen, subjectLabel: label }).system).toContain("Bahasa Inggris language rules")
    }
  )

  it.each(["sas", "tka"] as const)("keeps %s guidance for Fase A within the grade rules", (examType) => {
    const { system, user } = buildExamPrompt({ ...base, grade: 1, examType })
    expect(params(user).level_kognitif).not.toContain("C4")
    expect(system).not.toMatch(/3-[45] kalimat|HOTS/)
  })

  it("does not describe a multi-topic formatif sheet as one topic", () => {
    expect(buildExamPrompt({ ...base, topics: ["Energi", "Gaya"] }).system).not.toContain("satu topik")
  })

  it("drops unusable and irrelevant instructions", () => {
    const { system, user } = buildExamPrompt(base)
    expect(`${system}${user}`).not.toMatch(/tandai konteks|PDF/)
    expect(system).not.toContain("coordinate_plane")
    expect(system).not.toContain("\\times")
    expect(buildExamPrompt({ ...base, examSubject: "matematika", subjectLabel: "Matematika" }).system)
      .toContain("coordinate_plane")
  })

  it("asks for the same wrapped shape the structured call expects", () => {
    for (const { system } of [buildExamPrompt(base), buildRegeneratePrompt(regen)]) {
      expect(system).toContain("{ \"questions\": [")
      expect(system).not.toMatch(/JSON array|array JSON/)
    }
    const validator = buildValidatorPrompt({
      exam: { subject: "IPAS", grade: 4, examType: "sas" },
      curriculumText: "x",
      questions: [question]
    })
    expect(validator.system).toContain("{ \"items\": [")
  })

  it("includes item-writing rules", () => {
    const { system } = buildExamPrompt(base)
    expect(system).toContain("# Kaidah penulisan soal")
    expect(system).toMatch(/pengecoh/i)
    expect(system).toMatch(/posisi kunci/i)
  })
})

describe("regeneration prompt", () => {
  it("carries type, original, direction, exam type and class context", () => {
    const { system, user } = buildRegeneratePrompt({
      ...regen,
      type: "true_false",
      original: question,
      direction: "easier",
      examType: "sas",
      classContext: "Kelas suka sepak bola"
    })
    expect(system).toContain("\"_tag\": \"true_false\"")
    expect(system).not.toContain("\"_tag\": \"mcq_single\"")
    const payload = JSON.parse(user)
    expect(payload).toMatchObject({
      jenis_soal: "true_false",
      jenis_lembar: "sas",
      konteks_guru: "Kelas suka sepak bola"
    })
    expect(payload.soal_asal.text).toBe(question.text)
    expect(payload.arahan).toMatch(/mudah/)
  })

  it("grounds a PDF-only replacement in the PDF excerpts", () => {
    const { system } = buildRegeneratePrompt({ ...regen, sourceMode: "pdf_guru", curriculumText: "[hal. 2]\nisi" })
    expect(system).toContain("KUTIPAN PDF MATERI GURU")
    expect(system).not.toContain("BUKU SISWA")
  })
})

describe("validator and discussion prompts", () => {
  const exam = { subject: "Matematika", grade: 5, examType: "sas" }

  it("send figure data", () => {
    const validator = buildValidatorPrompt({ exam, curriculumText: "x", questions: [question] })
    const discussion = buildPembahasanPrompt({ exam, questions: [question] })
    for (const { user } of [validator, discussion]) expect(JSON.parse(user)[0].figure).toMatchObject({ radius: 7 })
  })

  it("judges against the material actually supplied", () => {
    const corpus = buildValidatorPrompt({ exam, curriculumText: base.curriculumText, questions: [question] }).system
    expect(corpus).toContain("Kompetensi yang diuji")
    expect(corpus).not.toMatch(/CP\/TP/)
    const pdf =
      buildValidatorPrompt({ exam, curriculumText: "[hal. 1]\nisi", sourceMode: "pdf_guru", questions: [question] })
        .system
    expect(pdf).toContain("KUTIPAN PDF MATERI GURU")
    expect(pdf).not.toContain("BUKU SISWA")
    const combine = buildValidatorPrompt({ exam, curriculumText: "x", sourceMode: "combine", questions: [question] })
    expect(combine.system).toContain("Materi PDF Guru")
    const topic = buildValidatorPrompt({ exam, curriculumText: "Energi", sourceMode: "topic", questions: [question] })
    expect(topic.system).not.toContain("BUKU SISWA")
  })
})
