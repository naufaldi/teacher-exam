import type {
  ExamDifficulty,
  ExamSubject,
  ExamType,
  Question,
  QuestionType,
  RegenerateDirection
} from "@teacher-exam/shared"
import type { Composition } from "./exam-type-profile"
import { resolveDifficultyDist, resolveExamGuidance } from "./exam-type-profile"
import type { PlannedSlot } from "./generation-plan"
import { buildMatematikaLatexPromptRules } from "./matematika-latex-prompt.js"
import { resolveKnownSubjectKey, serializeQuestionForPrompt } from "./pembahasan-prompt.js"
import { gradeAppropriatenessRules, phaseRoleCopyForGrade } from "./phase-prompt.js"
import {
  goalBlock,
  groundingBlock,
  type GroundingMode,
  groundingSections,
  itemWritingBlock,
  joinPromptSections,
  outputBlock,
  roleBlock,
  stopRulesBlock,
  structuredJsonOutputBlock,
  successCriteriaBlock,
  verificationBlock
} from "./prompt-blocks.js"
import { isMatematikaSubjectLabel, supportsFigures } from "./should-validate-latex.js"

export interface BuildPromptInput {
  examType: ExamType
  difficulty: ExamDifficulty
  examSubject?: ExamSubject | undefined
  subjectLabel: string
  grade: number
  /** One or more topics for the paper. AI distributes questions evenly across them when multiple are given. */
  topics: Array<string>
  totalSoal: number
  /** Full markdown curriculum corpus sent as the system-message baseline. */
  curriculumText: string
  sourceMode?: "default" | "pdf_guru" | "combine"
  /** True when the PDF file itself is attached; its excerpts are then not repeated in the prompt. */
  pdfAttached?: boolean | undefined
  classContext?: string | undefined
  exampleQuestions?: string | undefined
  composition?: Composition | undefined
  /** Fixed slots for a parallel part or a repair request, numbered from 1 within the request. */
  plan?: ReadonlyArray<PlannedSlot> | undefined
  /** Stems already written for this sheet. */
  avoidTexts?: ReadonlyArray<string> | undefined
}

export interface BuildRegeneratePromptInput {
  grade: number
  subjectLabel: string
  examSubject?: ExamSubject | undefined
  topic: string
  difficulty: string
  siblingTexts: ReadonlyArray<string>
  hint?: string | undefined
  curriculumText?: string | undefined
  sourceMode?: GroundingMode | undefined
  type?: QuestionType | undefined
  original?: Question | undefined
  direction?: RegenerateDirection | undefined
  examType?: ExamType | undefined
  classContext?: string | null | undefined
}

export interface BuiltPrompt {
  /** Sent as the provider `system` field — baseline grounding + output rules. */
  system: string
  /** Sent as the user message text block — task-specific parameters. */
  user: string
}

type Example = readonly [text: string, a: string, b: string, c: string, d: string, topic: string]

const EXAMPLES: Record<ExamSubject | "general", Example> = {
  matematika: ["Berapakah hasil dari $12 \\times 5$?", "50", "60", "70", "80", "Operasi Hitung"],
  bahasa_indonesia: [
    "Kata yang bermakna sama dengan \"gembira\" adalah ....",
    "sedih",
    "senang",
    "marah",
    "takut",
    "Kosakata"
  ],
  pendidikan_pancasila: [
    "Sikap yang mencerminkan sila ketiga Pancasila adalah ....",
    "memaksakan pendapat",
    "menjaga persatuan",
    "memilih teman",
    "menolak kerja bakti",
    "Pancasila"
  ],
  ipas: ["Bagian tumbuhan yang menyerap air dari tanah adalah ....", "daun", "akar", "bunga", "buah", "Tumbuhan"],
  bahasa_inggris: ["Which one is a fruit?", "chair", "mango", "pencil", "shoe", "Food"],
  general: [
    "Alat yang digunakan untuk menulis di papan tulis adalah ....",
    "penghapus",
    "spidol",
    "penggaris",
    "gunting",
    "Benda di kelas"
  ]
}

function exampleLine(subject: ExamSubject | null): string {
  const [text, option_a, option_b, option_c, option_d, topic] = EXAMPLES[subject ?? "general"]
  return JSON.stringify({
    _tag: "mcq_single",
    number: 1,
    text,
    option_a,
    option_b,
    option_c,
    option_d,
    correct_answer: "b",
    topic,
    difficulty: "mudah",
    cognitive_level: "C2"
  })
}

function promptSubject(examSubject: ExamSubject | undefined, label: string): ExamSubject | null {
  if (isMatematikaSubjectLabel(label)) return "matematika"
  if (examSubject !== undefined) return examSubject
  if (/\binggris\b|\benglish\b/i.test(label)) return "bahasa_inggris"
  return resolveKnownSubjectKey(label)
}

const BAB_TOPIC_PATTERN = /^Bab \d+:/

export function isBabTopic(topic: string): boolean {
  return BAB_TOPIC_PATTERN.test(topic.trim())
}

function buildTopicsInstruction(topics: ReadonlyArray<string>, totalSoal: number): string {
  const allBabTopics = topics.length > 0 && topics.every((topic) => isBabTopic(topic))

  if (allBabTopics && topics.length === 1) {
    return "Hanya gunakan konten dari Bab yang dipilih. Jangan mengambil materi dari Bab lain di korpus."
  }

  if (allBabTopics && topics.length > 1) {
    return `Distribusikan soal secara merata di antara semua Bab yang dipilih (sekitar ${
      Math.round(totalSoal / topics.length)
    } soal per Bab). Setiap soal harus berasal dari salah satu Bab yang dipilih saja dan mencantumkan nama Bab-nya di field "topic".`
  }

  if (topics.length > 1) {
    return `Distribusikan soal secara merata di antara semua topik (sekitar ${
      Math.round(totalSoal / topics.length)
    } soal per topik). Setiap soal harus mencantumkan nama topiknya di field "topic".`
  }

  return "Topik bersifat directive (fokus utama), bukan filter — Anda boleh mengambil konteks dari bab manapun di korpus selama relevan dengan topik."
}

function buildBahasaInggrisRules(grade: number): ReadonlyArray<string> {
  return [
    "Bahasa Inggris language rules:",
    `- Tulis field "text" (stem soal), semua "option_*", dan teks pernyataan dalam Bahasa Inggris sederhana (SD kelas ${grade}).`,
    "- Field \"topic\" boleh mengikuti topik yang dipilih guru (Bahasa Indonesia atau Inggris).",
    "- Jangan menulis stem atau opsi dalam Bahasa Indonesia, kecuali nama diri atau kutipan singkat dari bacaan."
  ]
}

function subjectRules(subject: ExamSubject | null, grade: number): ReadonlyArray<string> {
  if (subject === "matematika") return buildMatematikaLatexPromptRules()
  if (subject === "bahasa_inggris") return buildBahasaInggrisRules(grade)
  return []
}

const SHAPES: Record<QuestionType, ReadonlyArray<string>> = {
  mcq_single: [
    "  1. Pilihan Ganda (mcq_single):",
    "     { \"_tag\": \"mcq_single\", \"number\": 1, \"text\": \"...\", \"option_a\": \"...\", \"option_b\": \"...\", \"option_c\": \"...\", \"option_d\": \"...\", \"correct_answer\": \"a|b|c|d\", \"topic\": \"...\", \"difficulty\": \"mudah|sedang|sulit\", \"cognitive_level\": \"C1|C2|C3|C4\" }"
  ],
  mcq_multi: [
    "  2. Pilihan Ganda Kompleks (mcq_multi) — pilih 2–3 jawaban benar:",
    "     { \"_tag\": \"mcq_multi\", \"number\": 2, \"text\": \"...(awali dengan 'Pilih dua/tiga jawaban yang benar!')\", \"option_a\": \"...\", \"option_b\": \"...\", \"option_c\": \"...\", \"option_d\": \"...\", \"correct_answers\": [\"a\", \"c\"], \"topic\": \"...\", \"difficulty\": \"mudah|sedang|sulit\", \"cognitive_level\": \"C1|C2|C3|C4\" }",
    "     Catatan: correct_answers adalah array 2–3 huruf unik (a/b/c/d)."
  ],
  true_false: [
    "  3. Benar/Salah (true_false) — tabel pernyataan:",
    "     { \"_tag\": \"true_false\", \"number\": 3, \"text\": \"Tentukan apakah pernyataan berikut benar (B) atau salah (S):\", \"statements\": [{ \"text\": \"...\", \"answer\": \"B\" }, { \"text\": \"...\", \"answer\": \"S\" }, { \"text\": \"...\", \"answer\": \"B\" }], \"topic\": \"...\", \"difficulty\": \"mudah|sedang|sulit\", \"cognitive_level\": \"C1|C2|C3|C4\" }",
    "     Catatan: statements berisi 3–4 pernyataan; answer adalah \"B\" atau \"S\"."
  ]
}

const FIGURE_LINES: ReadonlyArray<string> = [
  "- Untuk topik geometri, pecahan, garis bilangan, jam, atau diagram batang, setiap soal BOLEH memiliki field opsional \"figure\".",
  "  Isi \"figure\" dengan null untuk soal non-diagram. Gambar dihitung dari angka pada figure, bukan dari model gambar.",
  "  Isi \"measure\" dengan besaran yang ditanyakan. Teks kunci harus sama dengan besaran itu.",
  "  - circle: { \"type\": \"circle\", \"radius\": 7, \"measure\": { \"kind\": \"area\" } }",
  "  - square: { \"type\": \"square\", \"side\": 8, \"measure\": \"area\" }",
  "  - rectangle: { \"type\": \"rectangle\", \"width\": 12, \"height\": 5, \"measure\": \"area\" }",
  "  - triangle: { \"type\": \"triangle\", \"base\": 10, \"height\": 6, \"measure\": \"area\" }",
  "  - trapezoid: { \"type\": \"trapezoid\", \"topBase\": 6, \"bottomBase\": 12, \"height\": 4, \"measure\": \"area\" }",
  "  - coordinate_plane: { \"type\": \"coordinate_plane\", \"xMin\": -2, \"xMax\": 4, \"yMin\": -1, \"yMax\": 5, \"points\": [{ \"x\": 1, \"y\": 2, \"label\": \"A\" }], \"measure\": { \"kind\": \"coordinates\", \"index\": 0 } }",
  "  - number_line: { \"type\": \"number_line\", \"min\": 0, \"max\": 10, \"step\": 1, \"marks\": [{ \"value\": 4 }], \"measure\": { \"kind\": \"value\", \"index\": 0 } }",
  "  - fraction bar: { \"type\": \"fraction\", \"denominator\": 4, \"shaded\": 3, \"measure\": \"value\", \"form\": \"bar\" }",
  "  - fraction circle: { \"type\": \"fraction\", \"denominator\": 4, \"shaded\": 1, \"measure\": \"value\", \"form\": \"circle\" }",
  "  - clock: { \"type\": \"clock\", \"hour\": 7, \"minute\": 30, \"measure\": \"time\" }",
  "  - bar_chart: { \"type\": \"bar_chart\", \"bars\": [{ \"name\": \"A\", \"value\": 2 }, { \"name\": \"B\", \"value\": 5 }], \"measure\": { \"kind\": \"sum\" } }"
]

function buildQuestionShapeOutputLines(
  totalSoal: number,
  subject: ExamSubject | null,
  figures: boolean,
  types: ReadonlyArray<QuestionType> = ["mcq_single", "mcq_multi", "true_false"]
): ReadonlyArray<string> {
  return [
    "Skema setiap soal (field \"_tag\" menentukan jenis):",
    `- Setiap soal WAJIB memiliki field "number" berurutan dari 1 sampai ${totalSoal}.`,
    ...types.flatMap((type) => SHAPES[type]),
    ...(figures ? FIGURE_LINES : []),
    ...(types.includes("mcq_single") ? ["Contoh minimal mcq_single (format benar):", `  ${exampleLine(subject)}`] : [])
  ]
}

function countBy<K extends string>(
  slots: ReadonlyArray<PlannedSlot>,
  pick: (slot: PlannedSlot) => K,
  keys: ReadonlyArray<K>
) {
  return Object.fromEntries(keys.map((key) => [key, slots.filter((slot) => pick(slot) === key).length]))
}

export function buildExamPrompt(input: BuildPromptInput): BuiltPrompt {
  if (input.topics.length === 0) {
    throw new Error("buildExamPrompt: topics must contain at least one item")
  }
  const profile = resolveExamGuidance(input.examType, input.grade, input.topics.length)
  const plan = input.plan
  const dist = plan !== undefined
    ? countBy(plan, (slot) => slot.difficulty, ["mudah", "sedang", "sulit"])
    : resolveDifficultyDist(input.examType, input.difficulty, input.totalSoal)
  const subject = promptSubject(input.examSubject, input.subjectLabel)
  const figures = supportsFigures(input.examSubject, input.subjectLabel)

  const planned = plan !== undefined
    ? countBy(plan, (slot) => slot.type, ["mcq_single", "mcq_multi", "true_false"])
    : undefined
  const comp = planned !== undefined
    ? {
      mcqSingle: planned["mcq_single"] ?? 0,
      mcqMulti: planned["mcq_multi"] ?? 0,
      trueFalse: planned["true_false"] ?? 0
    }
    : input.composition ?? { mcqSingle: input.totalSoal, mcqMulti: 0, trueFalse: 0 }

  const sourceMode = input.sourceMode ?? "default"
  const material = sourceMode === "pdf_guru" && input.pdfAttached === true ? "" : input.curriculumText
  const system = joinPromptSections([
    roleBlock(
      `Anda adalah generator soal ulangan SD untuk Kurikulum Merdeka ${phaseRoleCopyForGrade(input.grade)}.`
    ),
    goalBlock(
      `Hasilkan tepat ${input.totalSoal} soal sesuai composition_soal, distribusi kesulitan, dan level kognitif jenis lembar ini.`
    ),
    successCriteriaBlock([
      `JSON valid berisi tepat ${input.totalSoal} soal pada "questions" — tanpa prosa di luar JSON.`,
      "Field \"number\" berurutan 1..N; \"_tag\" sesuai composition_soal.",
      "Field difficulty dan cognitive_level sesuai batas jenis lembar.",
      "Field \"topic\" mengikuti instruksi topik (tunggal atau multi-topik).",
      "Semua nilai string memakai tanda kutip ganda valid JSON."
    ]),
    structuredJsonOutputBlock(),
    ...groundingSections(sourceMode, material, input.grade),
    profile.promptPreamble,
    ...subjectRules(subject, input.grade),
    ...gradeAppropriatenessRules(input.grade),
    `- Gaya soal: ${profile.stemHint}`,
    `- Hormati distribusi kesulitan target dan level kognitif yang diizinkan untuk jenis lembar ini.`,
    itemWritingBlock(),
    outputBlock(buildQuestionShapeOutputLines(input.totalSoal, subject, figures)),
    verificationBlock([
      "Hitung elemen \"questions\" — harus tepat jumlah soal diminta.",
      "Pastikan setiap \"_tag\", correct_answer/correct_answers, dan statements valid.",
      ...(subject === "matematika" ? ["Periksa escape backslash LaTeX ganda di JSON Matematika."] : []),
      "Pastikan distribusi kesulitan dan composition_soal sesuai parameter user."
    ]),
    stopRulesBlock([
      "Setelah JSON valid, jangan tulis apa pun lagi.",
      "Jangan minta klarifikasi; gunakan parameter user dan materi sumber."
    ])
  ])

  const topicsLabel = input.topics.length === 1
    ? (input.topics[0] ?? "")
    : input.topics.map((t, i) => `${i + 1}. ${t}`).join("\n")

  const topicsInstruction = plan !== undefined
    ? "Ikuti rencana_soal: setiap nomor memakai jenis, kesulitan, dan topik yang tercantum."
    : buildTopicsInstruction(input.topics, input.totalSoal)

  const typeParts: Array<string> = []
  if (comp.mcqSingle > 0) typeParts.push(`${comp.mcqSingle} soal pilihan ganda`)
  if (comp.mcqMulti > 0) typeParts.push(`${comp.mcqMulti} soal pilihan ganda kompleks`)
  if (comp.trueFalse > 0) typeParts.push(`${comp.trueFalse} soal benar/salah`)
  const compositionSentence = `Buatkan satu lembar berisi ${
    typeParts.join(", ")
  } (total ${input.totalSoal} soal) berdasarkan parameter berikut.`

  const params: Record<string, unknown> = {
    kelas: input.grade,
    mata_pelajaran: input.subjectLabel,
    topik: topicsLabel,
    jenis_lembar: input.examType,
    jumlah_soal: input.totalSoal,
    distribusi_kesulitan: dist,
    level_kognitif: profile.cognitiveLevels,
    composition_soal: {
      mcq_single: comp.mcqSingle,
      mcq_multi: comp.mcqMulti,
      true_false: comp.trueFalse
    }
  }
  if (input.classContext && input.classContext.trim() !== "") {
    params["konteks_guru"] = input.classContext.trim()
  }
  if (input.exampleQuestions && input.exampleQuestions.trim() !== "") {
    params["contoh_soal"] = input.exampleQuestions.trim()
  }
  if (plan !== undefined) {
    params["rencana_soal"] = plan.map((slot) => ({
      nomor: slot.number,
      jenis: slot.type,
      kesulitan: slot.difficulty,
      topik: slot.topic
    }))
  }
  if (input.avoidTexts !== undefined && input.avoidTexts.length > 0) {
    params["hindari_soal_mirip"] = input.avoidTexts.map((text) => text.slice(0, 120))
  }

  const pdfLines = sourceMode === "pdf_guru"
    ? ["Gunakan PDF materi guru (kutipan di system atau lampiran) sebagai sumber utama soal."]
    : sourceMode === "combine"
    ? [
      "Gunakan PDF materi guru (kutipan di system atau lampiran) sebagai konteks tambahan; korpus Buku Siswa tetap otoritatif."
    ]
    : []

  const user = [
    compositionSentence,
    topicsInstruction,
    ...pdfLines,
    "",
    JSON.stringify(params)
  ].join("\n")

  return { system, user }
}

const DIRECTIONS: Record<RegenerateDirection, string> = {
  easier: "Buat soal yang lebih mudah daripada soal_asal.",
  harder: "Buat soal yang lebih sulit daripada soal_asal.",
  simpler: "Gunakan bahasa yang lebih sederhana dan kalimat yang lebih pendek daripada soal_asal.",
  new_context: "Uji konsep yang sama dengan soal_asal, tetapi gunakan konteks atau situasi yang berbeda.",
  wrong_key: "Kunci jawaban soal_asal keliru. Tulis ulang soal dengan kunci yang benar dan tidak ambigu."
}

export function buildRegeneratePrompt(input: BuildRegeneratePromptInput): BuiltPrompt {
  const subject = promptSubject(input.examSubject, input.subjectLabel)
  const figures = supportsFigures(input.examSubject, input.subjectLabel)
  const type = input.type ?? "mcq_single"
  const material = input.curriculumText?.trim() ?? ""
  const mode = input.sourceMode ?? "default"
  const guidance = input.examType !== undefined ? resolveExamGuidance(input.examType, input.grade, 1) : undefined

  const system = joinPromptSections([
    roleBlock(
      `Anda adalah generator soal ulangan SD untuk Kurikulum Merdeka ${phaseRoleCopyForGrade(input.grade)}.`
    ),
    goalBlock(`Hasilkan tepat 1 soal ${type} pengganti yang berbeda dari soal yang ada.`),
    successCriteriaBlock([
      `JSON valid berisi tepat 1 objek ${type} pada "questions".`,
      "Soal tidak mirip daftar hindari_soal_mirip.",
      "Ikuti arahan dan petunjuk_guru dengan soal_asal sebagai acuan.",
      "Semua nilai string memakai tanda kutip ganda valid JSON."
    ]),
    structuredJsonOutputBlock(),
    ...(material !== "" ? groundingSections(mode, material, input.grade) : [groundingBlock(mode)]),
    ...(guidance !== undefined ? [guidance.promptPreamble, `- Gaya soal: ${guidance.stemHint}`] : []),
    ...subjectRules(subject, input.grade),
    ...gradeAppropriatenessRules(input.grade),
    itemWritingBlock(),
    outputBlock(buildQuestionShapeOutputLines(1, subject, figures, [type])),
    verificationBlock([
      `Pastikan "questions" berisi tepat 1 elemen dengan "_tag": "${type}".`,
      "Pastikan soal berbeda dari hindari_soal_mirip.",
      ...(subject === "matematika" ? ["Periksa escape backslash LaTeX ganda."] : [])
    ]),
    stopRulesBlock([
      "Setelah JSON valid, jangan tulis apa pun lagi.",
      "Jangan minta klarifikasi; gunakan parameter user."
    ])
  ])

  const userPayload: Record<string, unknown> = {
    kelas: input.grade,
    mata_pelajaran: input.subjectLabel,
    topik: input.topic,
    kesulitan: input.difficulty,
    jenis_soal: type,
    hindari_soal_mirip: input.siblingTexts.slice(0, 15).map((t) => t.substring(0, 160))
  }
  if (input.examType !== undefined && guidance !== undefined) {
    userPayload["jenis_lembar"] = input.examType
    userPayload["level_kognitif"] = guidance.cognitiveLevels
  }
  if (input.classContext?.trim()) userPayload["konteks_guru"] = input.classContext.trim()
  if (input.original !== undefined) userPayload["soal_asal"] = serializeQuestionForPrompt(input.original)
  if (input.direction !== undefined) userPayload["arahan"] = DIRECTIONS[input.direction]
  if (input.hint !== undefined && input.hint.trim() !== "") {
    userPayload["petunjuk_guru"] = input.hint.trim()
  }

  const user = JSON.stringify(userPayload)

  return { system, user }
}
