import type { SessionMonitorStudent } from "@teacher-exam/shared"

export function monitorScoreLabel(student: SessionMonitorStudent): string {
  if (student.score !== null) return String(student.score)
  if (student.state === "expired" && student.answeredCount === 0) return "Tanpa jawaban"
  return "–"
}
