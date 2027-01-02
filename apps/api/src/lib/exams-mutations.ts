import { refreshedExamTitle, type TitledExam, type UpdateExamInput } from "@teacher-exam/shared"

/**
 * Builds the partial column map for a PATCH /exams update from validated input,
 * including only the fields the caller actually provided. Callers add `updatedAt`.
 */
export function buildExamUpdateData(input: UpdateExamInput, current: TitledExam): Record<string, unknown> {
  const refreshed = input.title === undefined ? refreshedExamTitle(current, input) : undefined
  const provided = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
  return refreshed === undefined ? provided : { title: refreshed, ...provided }
}
