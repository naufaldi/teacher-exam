import { Schema } from "effect"
import { expect, it } from "vitest"
import {
  CurriculumCatalogResponseSchema,
  GenerateExamInputSchema,
  RegenerateQuestionInputSchema,
  UpdateExamInputSchema,
  UpdateProfileInputSchema
} from "../api.js"
import { BrowseBankSheetsUrlParamsSchema } from "../bank.js"
import { phaseForGrade } from "../curriculum.js"
import { validateGenerateExamInput } from "../pdf-upload.js"
import { CreateTemplateInputSchema, TemplateApplyResponseSchema } from "../templates.js"
import { decode, enforcesLimits, keepsFields, patcher, text } from "./schema-cases.js"

const base = { grade: 5, difficulty: "sedang", topics: ["Energi"], reviewMode: "fast" }
const generate = patcher({ ...base, subject: "ipas" })
const pdfGuru = patcher({
  ...base,
  sourceMode: "pdf_guru",
  pdfUploadId: "pdf-1",
  freeTopic: "Mengenal alat musik tradisional",
  subjectLabel: "Seni Budaya"
})
const without = (key: string) => ({ ...pdfGuru(), [key]: undefined })
const topics = (count: number) => Array.from({ length: count }, (_, i) => `Topik ${i}`)
const composition = (mcqSingle: unknown) => ({ mcqSingle, mcqMulti: 5, trueFalse: 5 })
const catalog = (grades: Array<object>) => [{ key: "ipas", label: "IPAS", family: "sains", optional: false, grades }]
const template = (config: object, name = "Latihan") => ({ name, config })
const full = generate({ examType: "latihan", totalSoal: 20, composition: composition(10) })

keepsFields([
  ["a generate request", GenerateExamInputSchema, { ...full, answerKeyCheck: "sampled" }],
  ["a regenerate request", RegenerateQuestionInputSchema, { type: "mcq_multi" }],
  ["a profile patch clearing the logo", UpdateProfileInputSchema, { schoolAddress: "Jl. Melati", schoolLogo: null }],
  ["a curriculum template", CreateTemplateInputSchema, template(full)],
  ["a PDF template", CreateTemplateInputSchema, template(pdfGuru())],
  ["an applied template", TemplateApplyResponseSchema, pdfGuru({ templateId: "tpl-1" })],
  [
    "a catalog",
    CurriculumCatalogResponseSchema,
    catalog([{ grade: 1, phase: "A", availability: "missing" }, { grade: 4, phase: "B", availability: "stubbed" }])
  ]
])

enforcesLimits([
  [
    "generate limits",
    GenerateExamInputSchema,
    [{ grade: 1 }, { topics: topics(8) }, { totalSoal: 5 }, { totalSoal: 50 }].map(generate),
    [
      { topics: [] },
      { topics: topics(9) },
      { topics: ["Valid", ""] },
      { totalSoal: 4 },
      { totalSoal: 51 },
      { totalSoal: 20.5 },
      { composition: composition(-1) },
      { composition: composition("fifteen") },
      { classContext: text(4001) },
      { exampleQuestions: text(8001) }
    ].map(generate)
  ],
  ["regenerate hint length", RegenerateQuestionInputSchema, [{ hint: text(1000) }], [{ hint: text(1001) }]],
  ["exam title length", UpdateExamInputSchema, [{ title: text(120) }], [{ title: " " }, { title: text(121) }]],
  [
    "catalog grades",
    CurriculumCatalogResponseSchema,
    [],
    [
      catalog([]),
      catalog([{ grade: 1, phase: "D", availability: "ready" }]),
      catalog([{ grade: 5, phase: "C", availability: "pending_pdf" }])
    ]
  ],
  [
    "template name, topics and subject",
    CreateTemplateInputSchema,
    [template(generate())],
    [
      template(generate(), ""),
      template(generate({ topics: [] })),
      template(base),
      template({ ...base, sourceMode: "combine" }),
      template({ ...base, sourceMode: "pdf_guru" })
    ]
  ],
  [
    "bank paging",
    BrowseBankSheetsUrlParamsSchema,
    [{ page: "1", limit: "100" }],
    [{ page: "0" }, { limit: "101" }]
  ]
])

it.each([
  ["12 Oktober 2026", "2026-10-12"],
  ["2026-10-12T00:00:00.000Z", "2026-10-12"],
  ["31 Februari 2026", "31 Februari 2026"]
])("stores exam date %s as %s", (examDate, expected) => {
  expect(decode(UpdateExamInputSchema, { examDate })).toEqual({ examDate: expected })
})

it("reads bank query numbers and maps grades to phases", () => {
  expect(decode(BrowseBankSheetsUrlParamsSchema, { grade: "5", page: "2" })).toEqual({ grade: 5, page: 2 })
  expect(([1, 2, 3, 4, 5, 6] as const).map((grade) => phaseForGrade(grade)).join("")).toBe("AABBCC")
})

it.each<[string, object, RegExp | null]>([
  ["default mode", generate({ sourceMode: "default" }), null],
  ["default mode without a subject", base, /mata pelajaran/i],
  ["default mode with a free subject", generate({ subjectLabel: "Seni Budaya" }), /mata pelajaran/i],
  ["combine mode", generate({ sourceMode: "combine", pdfUploadId: "pdf-1" }), null],
  ["combine mode without a PDF", generate({ sourceMode: "combine" }), /PDF/i],
  ["PDF mode", pdfGuru(), null],
  ["PDF mode without a PDF", without("pdfUploadId"), /PDF/i],
  ["PDF mode without a topic", without("freeTopic"), /topik/i],
  ["PDF mode without a subject", without("subjectLabel"), /mata pelajaran/i],
  ["PDF mode with a curriculum subject", pdfGuru({ subject: "ipas" }), /mata pelajaran/i]
])("validates the source of %s", (_label, input, error) => {
  const result = validateGenerateExamInput(Schema.decodeUnknownSync(GenerateExamInputSchema)(input))
  expect(result).toEqual(error === null ? null : expect.stringMatching(error))
})
