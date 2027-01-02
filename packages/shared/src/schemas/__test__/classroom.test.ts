import { Schema } from "effect"
import { expect, it } from "vitest"
import { AdminCorrectGradeInputSchema, AdminListQuerySchema, AdminUpdateTeacherInputSchema } from "../admin.js"
import { ClassAnalyticsResponseSchema, ExamAnalyticsResponseSchema } from "../analytics.js"
import {
  BulkCreateStudentsInputSchema,
  ClassSchema,
  CreateClassInputSchema,
  isCompleteClassTemplate,
  UpdateClassInputSchema
} from "../classes.js"
import { GradeResultInputSchema, SessionResultsResponseSchema } from "../results.js"
import {
  CreateSessionInputSchema,
  ExamSessionSchema,
  SessionAttemptSchema,
  SessionDetailResponseSchema,
  StartSessionInputSchema,
  SubmitSessionInputSchema
} from "../sessions.js"
import {
  type AnySchema,
  decode,
  enforcesLimits,
  keepsFields,
  type LimitCase,
  NOW,
  OPTIONS,
  patcher
} from "./schema-cases.js"

const stamps = { createdAt: NOW, updatedAt: NOW }
const identity = { name: "Kelas 5A", schoolName: "SDN Jakarta", academicYear: "2025/2026", defaultExamType: "formatif" }
const defaults = { semester: "ganjil", defaultExamDate: "2026-05-14", defaultDurationMinutes: 60 }
const classInput = patcher({ ...identity, ...defaults })
const storedClass = patcher({
  ...stamps,
  id: "cls-1",
  userId: "user-1",
  name: "Kelas 5A",
  schoolName: null,
  academicYear: null,
  semester: null,
  defaultExamType: null,
  defaultExamDate: null,
  defaultDurationMinutes: null,
  defaultInstructions: null
})

const window = { opensAt: NOW, closesAt: "2026-01-01T02:00:00.000Z", durationMinutes: 60 }
const create = patcher({ ...window, classId: "cls-1" })
const session = patcher({
  ...stamps,
  ...create(),
  id: "ses-1",
  examId: "exam-1",
  sessionCode: "ABC123",
  status: "open"
})
const answers = {
  "q-1": { _tag: "mcq_single", answer: "a" },
  "q-2": { _tag: "mcq_multi", answers: ["a", "c"] },
  "q-3": { _tag: "true_false", answers: [null, false, true] }
}
const submit = (given: object) => ({ token: "tok-abc", answers: given })
const attempt = {
  id: "ss-1",
  sessionId: "ses-1",
  studentId: null,
  studentName: "Budi",
  identifier: null,
  token: "tok-abc",
  joinedAt: NOW,
  submittedAt: null,
  deadlineAt: NOW,
  serverNow: NOW,
  answers
}

const question = { questionId: "q-1", number: 1, type: "mcq_single" }
const grade = patcher({ score: 80, correctCount: 8, answers: [{ ...question, isCorrect: true }] })
const result = patcher({
  ...stamps,
  ...grade(),
  id: "res-1",
  sessionId: "ses-1",
  sessionStudentId: "ss-1",
  studentName: "Budi",
  examId: "exam-1",
  totalCount: 10,
  gradedStatus: "auto",
  gradedAt: NOW
})
const stats = patcher({
  participantCount: 1,
  averageScore: 80,
  highestScore: 80,
  lowestScore: 80,
  passingCount: 1,
  passingThreshold: 70
})
const results = patcher({
  sessionId: "ses-1",
  examId: "exam-1",
  examTitle: "Latihan",
  results: [result()],
  stats: stats()
})
const rate = patcher({ ...question, correctRate: 75, answeredCount: 10 })
const analytics = patcher({
  examId: "exam-1",
  examTitle: "Latihan",
  sessionCount: 2,
  participantCount: 10,
  averageScore: 78,
  completionRate: 90,
  scoreDistribution: [{ range: "60-100", count: 9 }],
  perQuestion: [rate()]
})
const classAnalytics = patcher({
  classId: "cls-1",
  className: "Kelas 5A",
  examCount: 3,
  participantCount: 25,
  averageScore: 72
})

const profile = patcher({ expectedUpdatedAt: NOW, name: "Rina", school: "SD Negeri 1", schoolAddress: null })
const correction = patcher({ expectedUpdatedAt: NOW, score: 67, reason: "Kunci jawaban nomor 2 salah" })
const classInputs: Array<[string, AnySchema]> = [["create", CreateClassInputSchema], ["update", UpdateClassInputSchema]]

keepsFields([
  ["a legacy class", ClassSchema, storedClass()],
  ["a class with defaults", ClassSchema, storedClass({ ...classInput(), grade: 5, subject: "ipas" })],
  ["a student batch", BulkCreateStudentsInputSchema, {
    students: [{ name: "Budi", identifier: "001" }, { name: "S" }]
  }],
  ["a session", ExamSessionSchema, session()],
  ["a new session", CreateSessionInputSchema, create()],
  ["a join by name", StartSessionInputSchema, { studentName: "Budi", identifier: "NIS-001" }],
  ["a join by token", StartSessionInputSchema, { token: "tok-existing" }],
  ["partly answered true/false", SubmitSessionInputSchema, submit(answers)],
  ["a resumed attempt", SessionAttemptSchema, attempt],
  ["a results page", SessionResultsResponseSchema, results()],
  ["a manual grade", GradeResultInputSchema, grade()],
  ["exam analytics", ExamAnalyticsResponseSchema, analytics()],
  ["class analytics", ClassAnalyticsResponseSchema, classAnalytics()],
  ["a reasoned grade correction", AdminCorrectGradeInputSchema, correction()]
])

enforcesLimits([
  ...classInputs.map(([name, schema]): LimitCase => [
    `class ${name} identity`,
    schema,
    [classInput()],
    [
      { schoolName: undefined },
      { academicYear: undefined },
      { defaultExamType: undefined },
      { schoolName: "   " },
      { academicYear: "2025/2027" },
      { semester: "tengah" },
      { grade: 9 }
    ].map(classInput)
  ]),
  ["stored class fields", ClassSchema, [], [{ name: "" }, { subject: "fisika" }].map(storedClass)],
  ["student batches", BulkCreateStudentsInputSchema, [], [{ students: [] }, { students: [{ name: "" }] }]],
  ["session status", ExamSessionSchema, [], [session({ status: "paused" })]],
  ["session duration", CreateSessionInputSchema, [], [create({ durationMinutes: -5 })]],
  ["session join identity", StartSessionInputSchema, [], [{ identifier: "NIS-001" }]],
  [
    "non-empty answers",
    SubmitSessionInputSchema,
    [],
    ["mcq_multi", "true_false"].map((_tag) => submit({ "q-1": { _tag, answers: [] } }))
  ],
  [
    "result scores",
    SessionResultsResponseSchema,
    [],
    [
      results({ results: [result({ gradedStatus: "magic" })] }),
      results({ results: [result({ score: 150 })] }),
      results({ stats: stats({ averageScore: 101 }) })
    ]
  ],
  ["manual scores", GradeResultInputSchema, [], [grade({ score: -5 })]],
  [
    "exam analytics ranges",
    ExamAnalyticsResponseSchema,
    [],
    [
      { completionRate: 150 },
      { perQuestion: [rate({ correctRate: 150 })] },
      { scoreDistribution: [{ range: "0-59", count: -1 }] }
    ].map(analytics)
  ],
  ["class analytics counts", ClassAnalyticsResponseSchema, [], [classAnalytics({ examCount: -1 })]],
  [
    "admin profile fields",
    AdminUpdateTeacherInputSchema,
    [profile()],
    ["email", "role", "password", "username"].map((field) => profile({ [field]: "x" }))
  ],
  ["grade corrections", AdminCorrectGradeInputSchema, [], [{ reason: "  " }, { score: 101 }].map(correction)],
  ["admin paging", AdminListQuerySchema, [], [{ offset: "-1" }]]
])

it.each<[string, AnySchema, unknown, unknown]>([
  ...classInputs.map(([name, schema]): [string, AnySchema, unknown, unknown] => [
    `class ${name} identity`,
    schema,
    classInput({ name: " Kelas 5A ", schoolName: " SDN Jakarta ", academicYear: " 2025/2026" }),
    classInput()
  ]),
  ["admin profile name", AdminUpdateTeacherInputSchema, profile({ name: "  Rina " }), profile()],
  ["admin page offset", AdminListQuerySchema, { offset: "200" }, { offset: 200 }]
])("normalizes %s", (_label, schema, input, output) => {
  expect(decode(schema, input)).toEqual(output)
})

it.each([
  [{}, true],
  [{ schoolName: null, academicYear: null }, false],
  [{ defaultExamType: null }, false],
  [{ academicYear: "2025/2027" }, false]
])("isCompleteClassTemplate with %j is %s", (patch, complete) => {
  expect(isCompleteClassTemplate(Schema.decodeUnknownSync(ClassSchema)(storedClass({ ...identity, ...patch })))).toBe(
    complete
  )
})

it("strips answer keys from the public session detail", () => {
  const single = { id: "q-1", number: 1, _tag: "mcq_single", text: "2 + 2?", options: OPTIONS }
  const multi = { id: "q-2", number: 2, _tag: "mcq_multi", text: "Genap?", options: OPTIONS }
  const trueFalse = { id: "q-3", number: 3, _tag: "true_false", text: "Benar?", statements: [{ text: "Air basah" }] }
  const detail = { ...window, sessionCode: "ABC123", title: "Latihan", subject: "ipas", grade: 5, status: "open" }
  const questions = [
    { ...single, correct: "b" },
    { ...multi, correct: ["b", "d"] },
    { ...trueFalse, statements: [{ text: "Air basah", answer: true }] }
  ]
  expect(decode(SessionDetailResponseSchema, { ...detail, questions })).toEqual({
    ...detail,
    questions: [single, multi, trueFalse]
  })
})
