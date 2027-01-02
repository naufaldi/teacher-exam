import type { Exam } from "@teacher-exam/shared"

export interface WeeklyActivityDay {
  day: string
  count: number
  variant: "default" | "secondary"
}

const DAY_LABELS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"]

const localDateKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

export function computeStats(exams: ReadonlyArray<Exam>) {
  const finalCount = exams.filter((exam) => exam.status === "final").length
  return { totalSheets: exams.length, finalCount, draftCount: exams.length - finalCount }
}

/** Counts, for the 7 local days ending at `now`, the sheets created or last touched on each day. */
export function computeWeeklyActivity(exams: ReadonlyArray<Exam>, now: Date) {
  const activeDays = exams.map((exam) =>
    new Set(
      [exam.createdAt, exam.updatedAt, exam.bankedAt, exam.publishedAt].flatMap((date) =>
        date ? [localDateKey(new Date(date))] : []
      )
    )
  )
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getTime())
    date.setDate(date.getDate() - (6 - i))
    return { date, key: localDateKey(date) }
  })

  return {
    days: week.map(({ date, key }, i): WeeklyActivityDay => ({
      day: DAY_LABELS[date.getDay()] as string,
      count: activeDays.filter((days) => days.has(key)).length,
      variant: i === 6 ? "secondary" : "default"
    })),
    uniqueSheetCount: activeDays.filter((days) => week.some(({ key }) => days.has(key))).length
  }
}
