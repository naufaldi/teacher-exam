const SERVICE = "teacher-exam-api"

function emit(level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>): void {
  const time = new Date().toISOString()
  const hasExtra = extra !== undefined && Object.keys(extra).length > 0
  const line = process.env["NODE_ENV"] === "production"
    ? JSON.stringify({ service: SERVICE, level, msg, time, ...(hasExtra ? { extra } : {}) })
    : `[${SERVICE}] ${level.toUpperCase()} ${time} ${msg}${hasExtra ? ` ${JSON.stringify(extra)}` : ""}`
  console[level === "info" ? "log" : level](line)
}

/** Structured API process logging: JSON lines in production, readable lines in dev. */
export function logInfo(msg: string, extra?: Record<string, unknown>): void {
  emit("info", msg, extra)
}

export function logWarn(msg: string, extra?: Record<string, unknown>): void {
  emit("warn", msg, extra)
}

export function logError(msg: string, extra?: Record<string, unknown>): void {
  emit("error", msg, extra)
}
