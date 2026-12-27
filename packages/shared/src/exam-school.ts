export function resolveExamSchoolName(
  examSchoolName: string | null | undefined,
  profileSchool: string | null | undefined
): string {
  return examSchoolName?.trim() || profileSchool?.trim() || ""
}
