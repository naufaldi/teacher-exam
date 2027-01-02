import { refreshedExamTitle, type TitledExam, type UpdateExamInput } from "@teacher-exam/shared"

/**
 * Builds the partial column map for a PATCH /exams update from validated input,
 * including only the fields the caller actually provided. Callers add `updatedAt`.
 */
export function buildExamUpdateData(input: UpdateExamInput, current?: TitledExam): Record<string, unknown> {
  const updateData: Record<string, unknown> = {}
  const refreshed = current && input.title === undefined ? refreshedExamTitle(current, input) : undefined
  if (refreshed !== undefined) updateData["title"] = refreshed
  if (input.title !== undefined) updateData["title"] = input.title
  if (input.schoolName !== undefined) updateData["schoolName"] = input.schoolName
  if (input.academicYear !== undefined) updateData["academicYear"] = input.academicYear
  if (input.semester !== undefined) updateData["semester"] = input.semester
  if (input.examType !== undefined) updateData["examType"] = input.examType
  if (input.examDate !== undefined) updateData["examDate"] = input.examDate
  if (input.durationMinutes !== undefined) updateData["durationMinutes"] = input.durationMinutes
  if (input.instructions !== undefined) updateData["instructions"] = input.instructions
  if (input.classContext !== undefined) updateData["classContext"] = input.classContext
  if (input.status !== undefined) updateData["status"] = input.status
  if (input.reviewMode !== undefined) updateData["reviewMode"] = input.reviewMode
  return updateData
}
