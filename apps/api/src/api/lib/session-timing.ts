import type { examSessions } from "@teacher-exam/db"
import type { SessionStatus } from "@teacher-exam/shared"

type SessionRow = typeof examSessions.$inferSelect
type SessionWindow = Pick<SessionRow, "closesAt" | "durationMinutes" | "status">

const SUBMIT_GRACE_MS = 60_000

/** When an attempt runs out of time: its own duration from joining, capped at the session end. */
export function attemptDeadline({ closesAt, durationMinutes }: SessionWindow, joinedAt: Date): Date {
  if (durationMinutes === null || durationMinutes <= 0) return closesAt
  return new Date(Math.min(closesAt.getTime(), joinedAt.getTime() + durationMinutes * 60_000))
}

/** Whether an attempt may still save or submit, allowing a short grace unless the teacher closed the session. */
export function acceptsWrites(session: SessionWindow, joinedAt: Date, now: Date): boolean {
  return session.status !== "closed" &&
    now.getTime() <= attemptDeadline(session, joinedAt).getTime() + SUBMIT_GRACE_MS
}

/** The status students experience at `now`, whatever status is stored. */
export function effectiveSessionStatus(session: SessionRow, now: Date): SessionStatus {
  if (session.status === "closed" || now >= session.closesAt) return "closed"
  return now >= session.opensAt ? "open" : "scheduled"
}
