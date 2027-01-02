import { type ExamType, phaseForGrade, type Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { buildPembahasanPrompt } from "../pembahasan-prompt"
import {
  buildExamPrompt,
  type BuildPromptInput,
  buildRegeneratePrompt,
  type BuildRegeneratePromptInput,
  type BuiltPrompt
} from "../prompt"
import { type BuildValidatorInput, buildValidatorPrompt } from "../validator-prompt"

const CORPUS = "## Bab 1: Energi\n**Kompetensi yang diuji:** menjelaskan energi"
const examTypes: ReadonlyArray<ExamType> = ["latihan", "formatif", "sts", "sas", "tka"]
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
const exam = { subject: "Matematika", grade: 5, examType: "sas" }

const parsed = ({ system, user }: BuiltPrompt) => ({ system, user, params: JSON.parse(user.slice(user.indexOf("{"))) })
const build = (input: Partial<BuildPromptInput> = {}) =>
  parsed(buildExamPrompt({
    examType: "formatif",
    difficulty: "campuran",
    examSubject: "ipas",
    subjectLabel: "IPAS",
    grade: 4,
    topics: ["Energi"],
    totalSoal: 10,
    curriculumText: CORPUS,
    ...input
  }))
const regen = (input: Partial<BuildRegeneratePromptInput> = {}) =>
  parsed(buildRegeneratePrompt({
    grade: 4,
    subjectLabel: "IPAS",
    topic: "Energi",
    difficulty: "sedang",
    siblingTexts: [],
    ...input
  }))
const validate = (input: Partial<BuildValidatorInput> = {}) =>
  buildValidatorPrompt({ exam, curriculumText: CORPUS, questions: [question], ...input })
const headings = (system: string) => system.match(/^# .+$/gm)!.map((line) => line.replace(/ \(.*/, ""))
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)

describe("exam prompt", () => {
  it("puts rules and corpus in the system message and request parameters in the user message", () => {
    const { params, system, user } = build({ examType: "sas", topics: ["Hak dan Kewajiban"], classContext: " " })
    expect(headings(system)).toEqual([
      "# Peran",
      "# Tujuan",
      "# Kriteria keberhasilan",
      "# Kontrak output JSON",
      "# Grounding",
      "# Kaidah penulisan soal",
      "# Output",
      "# Verifikasi",
      "# Aturan berhenti"
    ])
    expect(system).toMatch(/KORPUS BUKU SISWA.*Fase B/)
    expect(system).toContain(`${CORPUS}\n--- AKHIR KORPUS ---`)
    expect(system).not.toContain("Hak dan Kewajiban")
    expect(user).not.toContain("Bab 1")
    expect(params).toEqual({
      kelas: 4,
      mata_pelajaran: "IPAS",
      topik: "Hak dan Kewajiban",
      jenis_lembar: "sas",
      jumlah_soal: 10,
      distribusi_kesulitan: expect.any(Object),
      level_kognitif: ["C2", "C3", "C4"],
      composition_soal: { mcq_single: 10, mcq_multi: 0, true_false: 0 }
    })
    for (const shape of ["mcq_single", "mcq_multi", "true_false"]) expect(system).toContain(`"_tag": "${shape}"`)
    expect(system).toMatch(/correct_answers[\s\S]*statements/)
    expect(() => build({ topics: [] })).toThrow("topics must contain at least one item")
  })

  it.each(
    [
      ["formatif", "sedang", 30, [30, 0, 0]],
      ["sts", "sulit", 40, [29, 6, 5]],
      ["latihan", "campuran", 25, [15, 5, 5]]
    ] as const
  )("keeps %s counts consistent", (examType, difficulty, totalSoal, [mcqSingle, mcqMulti, trueFalse]) => {
    const { params, system, user } = build({
      examType,
      difficulty,
      totalSoal,
      composition: { mcqSingle, mcqMulti, trueFalse },
      classContext: " Fokus cerita\nkeagamaan ",
      exampleQuestions: "Contoh"
    })
    expect(system).toContain(`tepat ${totalSoal} soal`)
    expect(user).toContain(`berisi ${mcqSingle} soal pilihan ganda`)
    expect(user.includes(`${mcqMulti} soal pilihan ganda kompleks`)).toBe(mcqMulti > 0)
    expect(user.includes("benar/salah")).toBe(trueFalse > 0)
    expect(sum(params.distribusi_kesulitan)).toBe(totalSoal)
    expect(params).toMatchObject({
      jumlah_soal: totalSoal,
      composition_soal: { mcq_single: mcqSingle, mcq_multi: mcqMulti, true_false: trueFalse },
      konteks_guru: "Fokus cerita\nkeagamaan",
      contoh_soal: "Contoh"
    })
  })

  it("derives counts from a fixed plan", () => {
    const { params } = build({
      totalSoal: 2,
      plan: [
        { number: 1, type: "mcq_multi", difficulty: "sulit", topic: "Energi" },
        { number: 2, type: "true_false", difficulty: "sulit", topic: "Energi" }
      ],
      avoidTexts: ["x".repeat(200)]
    })
    expect(params).toMatchObject({
      distribusi_kesulitan: { mudah: 0, sedang: 0, sulit: 2 },
      composition_soal: { mcq_single: 0, mcq_multi: 1, true_false: 1 },
      rencana_soal: [{ nomor: 1, jenis: "mcq_multi", kesulitan: "sulit", topik: "Energi" }, { nomor: 2 }],
      hindari_soal_mirip: ["x".repeat(120)]
    })
  })

  it.each([
    [["Energi"], "Energi", /directive.*bukan filter/],
    [["Energi", "Gaya"], "1. Energi\n2. Gaya", /merata.*5 soal per topik/],
    [["Bab 1: Energi"], "Bab 1: Energi", /Hanya gunakan konten dari Bab yang dipilih/],
    [["Bab 1: Energi", "Bab 2: Gaya"], "1. Bab 1: Energi\n2. Bab 2: Gaya", /merata.*5 soal per Bab.*dipilih saja/]
  ])("scopes topics %j", (topics, topik, rule) => {
    const { params, user } = build({ topics })
    expect(params.topik).toBe(topik)
    expect(user).toMatch(rule)
  })

  it.each(
    [
      ["default", /KORPUS BUKU SISWA/, /PDF/],
      ["combine", /PDF materi guru.*konteks tambahan[\s\S]*KORPUS BUKU SISWA/, /KUTIPAN PDF/],
      ["pdf_guru", /sumber utama[\s\S]*KUTIPAN PDF MATERI GURU/, /BUKU SISWA/]
    ] as const
  )("grounds %s mode in the matching material", (sourceMode, present, absent) => {
    const { system } = build({ sourceMode })
    expect(system).toMatch(present)
    expect(system).not.toMatch(absent)
  })

  it("strips reading-text indentation from the corpus only", () => {
    const pdf = "--- Materi PDF Guru ---\n**Teks bacaan:** |\n  tetap"
    const { system } = build({
      sourceMode: "combine",
      curriculumText: `**Teks bacaan:** |\n  satu\n\n    dua\nakhir\n${pdf}`
    })
    expect(system).toContain(`**Teks bacaan:** |\nsatu\n\n  dua\nakhir\n${pdf}`)
  })

  it("adds LaTeX rules and figure specs for Matematika only", () => {
    const math = build({ examSubject: undefined, subjectLabel: "Matematika" }).system
    for (const rule of ["$inline$", "$$display$$", "\\\\times", "pemisah ribuan", "tanpa delimiter", "Rp350.000"]) {
      expect(math).toContain(rule)
    }
    expect(math).toContain("Jangan mulai field \"text\" dengan `$`")
    expect(math).toMatch(/opsional "figure"[\s\S]*circle[\s\S]*coordinate_plane/)
    expect(regen({ examSubject: "matematika", subjectLabel: "Matematika" }).system).toContain("$inline$")
    const { system, user } = build()
    expect(`${system}${user}`).not.toMatch(/tandai konteks|PDF|\$inline\$|coordinate_plane|\\times|language rules/)
  })
})

describe("Fase A and consistency", () => {
  it.each([1, 2])("uses low-grade guidance for grade %i", (grade) => {
    for (const examType of examTypes) {
      const { params, system } = build({ grade, examType })
      expect(system).toContain(`Fase A (Kelas ${grade})`)
      expect(system).toContain("kalimat pendek")
      expect(params.level_kognitif).toEqual(["C1", "C2"])
      expect(system).not.toMatch(/3-[45] kalimat|HOTS/)
    }
    expect(regen({ grade, examType: "tka" }).params.level_kognitif).toEqual(["C1", "C2"])
    expect(validate({ exam: { ...exam, grade } }).system).toMatch(new RegExp(`Fase A.*kelas ${grade}`))
  })

  it.each([1, 2, 3, 4, 5, 6] as const)("mentions only the requested phase and grade for grade %i", (grade) => {
    const english = { subject: "Bahasa Inggris", grade, examType: "sas" }
    const prompts = [
      ...examTypes.map((examType) =>
        build({ grade, examType, examSubject: "bahasa_inggris", subjectLabel: "Bahasa Inggris" })
      ),
      regen({ grade, examSubject: "bahasa_inggris", curriculumText: "materi" }),
      validate({ exam: english }),
      buildPembahasanPrompt({ exam: english, questions: [question] })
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

  it.each(["Bahasa Inggris", "bahasa inggris", "B. Inggris", "English"])("applies English rules for %s", (label) => {
    const pdf = build({ examSubject: undefined, subjectLabel: label, sourceMode: "pdf_guru" })
    expect(pdf.system).toContain("Bahasa Inggris language rules")
    expect(regen({ subjectLabel: label }).system).toContain("Bahasa Inggris language rules")
  })

  it("keeps guidance and output contracts consistent", () => {
    expect(build({ topics: ["Energi", "Gaya"] }).system).not.toContain("satu topik")
    for (const { system } of [build(), regen()]) {
      expect(system).toContain("{ \"questions\": [")
      expect(system).not.toMatch(/JSON array|array JSON/)
      expect(system).toMatch(/pengecoh[\s\S]*posisi kunci/i)
    }
    expect(validate().system).toContain("{ \"items\": [")
  })
})

describe("regeneration prompt", () => {
  it("asks for one mcq_single by default and includes the corpus only when given", () => {
    const { params, system } = regen({ siblingTexts: Array.from({ length: 20 }, () => "s".repeat(200)) })
    expect(headings(system)).toEqual(expect.arrayContaining(["# Peran", "# Tujuan", "# Grounding", "# Verifikasi"]))
    expect(system).not.toContain("KORPUS BUKU SISWA")
    expect(params).toEqual({
      kelas: 4,
      mata_pelajaran: "IPAS",
      topik: "Energi",
      kesulitan: "sedang",
      jenis_soal: "mcq_single",
      hindari_soal_mirip: Array.from({ length: 15 }, () => "s".repeat(160))
    })
    expect(regen({ curriculumText: CORPUS }).system).toMatch(/KORPUS BUKU SISWA.*\n## Bab 1: Energi/)
  })

  it("carries type, original, direction, hint, exam type and class context", () => {
    const { params, system } = regen({
      type: "true_false",
      original: question,
      direction: "easier",
      hint: " Tentang bola ",
      examType: "sas",
      classContext: "Kelas suka sepak bola",
      sourceMode: "pdf_guru",
      curriculumText: "[hal. 2]\nisi"
    })
    expect(system).toContain("\"_tag\": \"true_false\"")
    expect(system).toContain("KUTIPAN PDF MATERI GURU")
    expect(system).not.toMatch(/"_tag": "mcq_single"|BUKU SISWA/)
    expect(params).toMatchObject({
      jenis_soal: "true_false",
      jenis_lembar: "sas",
      konteks_guru: "Kelas suka sepak bola",
      petunjuk_guru: "Tentang bola",
      soal_asal: { text: question.text },
      arahan: expect.stringMatching(/mudah/)
    })
  })
})

describe("validator prompt", () => {
  it("serializes questions and lists the allowed statuses", () => {
    const { system, user } = validate()
    expect(headings(system)).toEqual(
      expect.arrayContaining(["# Grounding", "# Kelengkapan", "# Kontrak output JSON", "# Verifikasi"])
    )
    expect(system).toContain("valid | needs_review | invalid")
    expect(system).not.toMatch(/CP\/TP/)
    expect(JSON.parse(user)).toMatchObject([{ number: 1, text: question.text, figure: { radius: 7 } }])
    expect(() => validate({ questions: [] })).toThrow(/must not be empty/)
  })

  it.each(
    [
      ["default", /Kompetensi yang diuji[\s\S]*KORPUS BUKU SISWA/, /KUTIPAN PDF/],
      ["combine", /Materi PDF Guru[\s\S]*KORPUS BUKU SISWA/, /KUTIPAN PDF/],
      ["pdf_guru", /KUTIPAN PDF MATERI GURU/, /BUKU SISWA/],
      ["topic", /Topik: ## Bab 1/, /BUKU SISWA/]
    ] as const
  )("judges against %s material", (sourceMode, present, absent) => {
    const { system } = validate({ sourceMode })
    expect(system).toMatch(present)
    expect(system).not.toMatch(absent)
  })
})
