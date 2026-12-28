import type { ExamSubject, Grade } from "@teacher-exam/shared"
import { BookOpen, GraduationCap } from "lucide-react"
import type { Dispatch, SetStateAction } from "react"
import { SUBJECT_OPTIONS } from "../../lib/subjects.js"

export const ALL_GRADES: ReadonlyArray<Grade> = [1, 2, 3, 4, 5, 6] as const

interface ProfileAudienceFieldsProps {
  grades: ReadonlyArray<Grade>
  subjects: ReadonlyArray<ExamSubject>
  setGrades: Dispatch<SetStateAction<Array<Grade>>>
  setSubjects: Dispatch<SetStateAction<Array<ExamSubject>>>
}

export function ProfileAudienceFields({
  grades,
  setGrades,
  setSubjects,
  subjects
}: ProfileAudienceFieldsProps) {
  const toggleGrade = (g: Grade) => {
    setGrades((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g].sort()))
  }
  const toggleSubject = (s: ExamSubject) => {
    setSubjects((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]))
  }

  return (
    <>
      <fieldset className="flex flex-col gap-3">
        <legend className="text-body-sm font-medium text-text-secondary inline-flex items-center gap-2">
          <GraduationCap size={16} aria-hidden="true" /> Kelas yang diajar
        </legend>
        <div className="flex flex-wrap gap-2">
          {ALL_GRADES.map((g) => {
            const active = grades.includes(g)
            return (
              <button
                key={g}
                type="button"
                onClick={() => toggleGrade(g)}
                aria-pressed={active}
                className={`rounded-pill border px-4 py-1.5 text-body-sm font-medium transition-colors ${
                  active
                    ? "border-primary-600 bg-primary-50 text-primary-700"
                    : "border-border-default bg-bg-surface text-text-tertiary hover:border-kertas-300 hover:bg-kertas-50"
                }`}
              >
                Kelas {g}
              </button>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-body-sm font-medium text-text-secondary inline-flex items-center gap-2">
          <BookOpen size={16} aria-hidden="true" /> Mata pelajaran
        </legend>
        <div className="flex flex-wrap gap-2">
          {SUBJECT_OPTIONS.map((opt) => {
            const active = subjects.includes(opt.value)
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggleSubject(opt.value)}
                aria-pressed={active}
                className={`rounded-pill border px-4 py-1.5 text-body-sm font-medium transition-colors ${
                  active
                    ? "border-primary-600 bg-primary-50 text-primary-700"
                    : "border-border-default bg-bg-surface text-text-tertiary hover:border-kertas-300 hover:bg-kertas-50"
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </fieldset>
    </>
  )
}

export function ProfileErrorAlert({ error }: { error: string | null }) {
  if (!error) return null
  return (
    <div
      role="alert"
      className="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-body-sm text-amber-800"
    >
      {error}
    </div>
  )
}
