import { Schema } from "effect"
import { expect, it } from "vitest"
import {
  ExamListItemSchema,
  ExamSchema,
  ExamWithQuestionsSchema,
  GeneratedQuestionSchema,
  normalizeExamType,
  QuestionSchema,
  resolveHeaderKop,
  SchoolAddressSchema,
  SchoolLogoDataUrlSchema
} from "../entities.js"
import { ExportVariantSchema } from "../export.js"
import {
  AcademicYearSchema,
  AnswerLetterSchema,
  ExamSubjectSchema,
  GradeSchema,
  MultiAnswerSchema,
  SUBJECT_LABEL
} from "../primitives.js"
import { CreateQuestionInputSchema, ReorderQuestionsInputSchema } from "../question-compose.js"
import {
  accepts,
  decode,
  enforcesLimits,
  keepsFields,
  NOW,
  OPTIONS,
  patcher,
  statements,
  text
} from "./schema-cases.js"

const LOGO = "data:image/png;base64,iVBORw0KGgo="
const single = { _tag: "mcq_single", text: "Ibukota?", options: OPTIONS, correct: "a" }
const multi = { ...single, _tag: "mcq_multi", correct: ["a", "c"] }
const trueFalse = (count: number) => ({ _tag: "true_false", text: "Benar?", statements: statements(count) })
const stored = patcher({
  id: "q_1",
  examId: "e_1",
  number: 1,
  topic: "Geografi",
  difficulty: "mudah",
  status: "accepted",
  validationStatus: null,
  validationReason: null,
  createdAt: NOW
})
const generatedBase = { number: 1, text: "Soal?", topic: "Geografi", difficulty: "mudah" }
const generatedOptions = { ...generatedBase, option_a: "A", option_b: "B", option_c: "C", option_d: "D" }
const generated = patcher({ ...generatedOptions, _tag: "mcq_single", correct_answer: "b" })
const generatedTrueFalse = (answer: unknown) => ({
  ...generatedBase,
  _tag: "true_false",
  statements: ["p1", "p2", "p3"].map((value) => ({ text: value, answer }))
})
const summary = {
  id: "exam-1",
  userId: "user-1",
  title: "Test Exam",
  subject: "bahasa_indonesia",
  subjectLabel: null,
  grade: 6,
  difficulty: "campuran",
  topics: ["Teks Narasi", "Puisi"],
  reviewMode: "fast",
  status: "draft",
  schoolName: null,
  academicYear: null,
  semester: null,
  examType: "formatif",
  examDate: null,
  durationMinutes: null,
  instructions: null,
  classContext: null,
  createdAt: NOW,
  updatedAt: NOW
}
const exam = patcher({ ...summary, discussionMd: null })

keepsFields([
  ["a single-choice question", QuestionSchema, stored({ ...single, figure: null, sourcePage: 4 })],
  [
    "a question with quality metadata",
    QuestionSchema,
    stored({
      ...single,
      figure: { type: "circle", radius: 7, label: "r = 7 cm" },
      cognitiveLevel: "C2",
      intendedType: "true_false",
      qualityFindings: [{ code: "duplicate_options", message: "Pilihan kembar." }]
    })
  ],
  ["a multi-choice question", QuestionSchema, stored(multi)],
  ["a true/false question", QuestionSchema, stored(trueFalse(3))],
  ["a generated question with a raw invalid figure", GeneratedQuestionSchema, generated({ figure: { type: "x" } })],
  [
    "a generated multi-choice question",
    GeneratedQuestionSchema,
    { ...generatedOptions, _tag: "mcq_multi", correct_answers: ["a", "c"] }
  ],
  ["a generated true/false question", GeneratedQuestionSchema, generatedTrueFalse("B")],
  ["an exam", ExamSchema, exam({ semester: "genap" })],
  ["an exam without its owner", ExamSchema, { ...summary, userId: undefined }],
  [
    "an exam with invalid questions",
    ExamWithQuestionsSchema,
    exam({ questions: [stored(single)], invalidQuestions: [{ id: "q_2", number: 2, reason: "Kunci tidak valid" }] })
  ]
])

enforcesLimits([
  ["grade", GradeSchema, [1, 2, 3, 4, 5, 6], [0, 7, "1"]],
  ["answer letter", AnswerLetterSchema, ["a", "b", "c", "d"], ["e", "A"]],
  [
    "export variant",
    ExportVariantSchema,
    ["soal", "lembar_jawaban", "soal_lembar_jawaban", "kunci", "pembahasan", "kisi_kisi", "kartu_soal"],
    ["semua"]
  ],
  [
    "multi answer",
    MultiAnswerSchema,
    [["a", "b"], ["a", "b", "c"]],
    [[], ["a"], ["a", "a"], ["a", "e"], ["a", "b", "c", "d"]]
  ],
  ["academic year", AcademicYearSchema, ["2025/2026"], ["2025/2027", "2025-2026", "2025/26", "abcd/efgh", " "]],
  ["school address", SchoolAddressSchema, ["Jl. Melati No. 12"], [text(201), "Jl.\nMelati"]],
  [
    "school logo",
    SchoolLogoDataUrlSchema,
    [LOGO],
    ["data:image/webp;base64,AAAA", `data:image/png;base64,${"A".repeat(120 * 1024)}`]
  ],
  [
    "stored question shape",
    QuestionSchema,
    [stored(trueFalse(4))],
    [trueFalse(2), trueFalse(5), { ...multi, correct: ["a"] }, { ...single, _tag: "short_answer" }].map(stored)
  ],
  [
    "generated question shape",
    GeneratedQuestionSchema,
    [generated()],
    [generated({ difficulty: "campuran" }), generatedTrueFalse(true)]
  ],
  [
    "new question content",
    CreateQuestionInputSchema,
    [single, multi, trueFalse(3)],
    [
      { ...single, text: "  " },
      { ...single, options: { ...OPTIONS, d: " " } },
      { ...multi, correct: ["a"] },
      trueFalse(2),
      { _tag: "essay", text: "Soal" }
    ]
  ],
  [
    "question order",
    ReorderQuestionsInputSchema,
    [{ questionIds: ["q2", "q1"] }],
    [{ questionIds: [] }, { questionIds: ["q1", "q1"] }]
  ],
  [
    "exam fields",
    ExamSchema,
    [exam()],
    [exam({ discussionMd: text(100_001) }), exam({ topics: undefined }), exam({ semester: "tengah" })]
  ]
])

it("labels every subject and trims academic years", () => {
  expect(Object.keys(SUBJECT_LABEL)).toEqual(ExamSubjectSchema.literals)
  expect(decode(AcademicYearSchema, " 2025/2026 ")).toBe("2025/2026")
})

it("drops discussionMd from list items but requires it on the detail", () => {
  const full = Schema.decodeUnknownSync(ExamSchema)(exam({ discussionMd: "Pembahasan" }))
  expect(Schema.encodeSync(ExamListItemSchema)(full)).toEqual(summary)
  expect(accepts(ExamWithQuestionsSchema, { ...summary, questions: [] })).toBe(false)
})

it("falls back to the stored school and drops an invalid logo in the kop", () => {
  const kop = { name: " ", address: " Jl. Melati ", logoDataUrl: "https://evil.example/x.png" }
  expect(resolveHeaderKop({ schoolName: "SD 1", kop })).toEqual({
    name: "SD 1",
    address: "Jl. Melati",
    logoDataUrl: null
  })
  expect(resolveHeaderKop({ schoolName: null, kop: undefined }).name).toBe("SD Negeri ___________")
})

it.each([["TKA", "tka"], [" sts ", "sts"], ["lain", "formatif"], [null, "formatif"]])(
  "normalizes exam type %j to %s",
  (raw, expected) => expect(normalizeExamType(raw)).toBe(expected)
)
