export const TOTAL_POINTS = 100

export function formatPointsPerQuestion(totalSoal: number): string {
  if (totalSoal <= 0) return "0"
  if (TOTAL_POINTS % totalSoal === 0) return String(TOTAL_POINTS / totalSoal)
  return `${TOTAL_POINTS}/${totalSoal}`
}
