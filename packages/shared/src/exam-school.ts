export function resolveExamSchoolName(
  exam: { readonly status: string; readonly schoolName: string | null | undefined },
  profileSchool: string | null | undefined
): string {
  const examSchool = exam.schoolName?.trim() ?? ""
  if (examSchool !== "" || exam.status === "final") return examSchool
  return profileSchool?.trim() ?? ""
}
