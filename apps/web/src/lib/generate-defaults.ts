import type { ExamSubject, Grade } from "@teacher-exam/shared"
import { ExamSubjectSchema, GradeSchema } from "@teacher-exam/shared"
import { Option, Schema } from "effect"

export interface GenerateTeacher {
  readonly id: string
  readonly gradesTaught?: unknown
  readonly subjectsTaught?: unknown
}

export interface GenerateDefaults {
  readonly grade?: Grade | undefined
  readonly subject?: ExamSubject | undefined
}

const LastChoiceSchema = Schema.parseJson(Schema.Struct({
  grade: GradeSchema,
  subject: Schema.optional(ExamSubjectSchema)
}))

const isGrade = Schema.is(GradeSchema)
const isSubject = Schema.is(ExamSubjectSchema)

const storageKey = (teacherId: string) => `generate:last-choice:${teacherId}`

function readLastChoice(teacherId: string): Option.Option<GenerateDefaults> {
  try {
    return Schema.decodeUnknownOption(LastChoiceSchema)(window.localStorage.getItem(storageKey(teacherId)))
  } catch {
    return Option.none()
  }
}

function isTaughtInGrade(subject: ExamSubject, grade: Grade): boolean {
  return grade >= 3 || (subject !== "ipas" && subject !== "bahasa_inggris")
}

function profileDefaults(teacher: GenerateTeacher): GenerateDefaults {
  const grades = Array.isArray(teacher.gradesTaught) ? teacher.gradesTaught.filter((g) => isGrade(g)) : []
  const subjects = Array.isArray(teacher.subjectsTaught) ? teacher.subjectsTaught.filter((s) => isSubject(s)) : []
  for (const grade of grades) {
    const subject = subjects.find((candidate) => isTaughtInGrade(candidate, grade))
    if (subject !== undefined) return { grade, subject }
  }
  return {
    grade: grades[0],
    subject: subjects[0]
  }
}

/** Grade and subject Generate starts with: the teacher's last choice on this device, else their profile. */
export function readGenerateDefaults(teacher: GenerateTeacher | undefined): GenerateDefaults {
  if (teacher === undefined) return {}
  return Option.getOrElse(readLastChoice(teacher.id), () => profileDefaults(teacher))
}

/** Remembers the grade and subject of the teacher's latest sheet. */
export function rememberGenerateChoice(teacher: GenerateTeacher | undefined, choice: GenerateDefaults): void {
  if (teacher === undefined || choice.grade === undefined) return
  const subject = choice.subject ?? readGenerateDefaults(teacher).subject
  try {
    window.localStorage.setItem(storageKey(teacher.id), JSON.stringify({ grade: choice.grade, subject }))
  } catch {
    return
  }
}
