import type { BrowserRunBinding } from "./api/services/export-browser-run"
import type { R2BucketBinding } from "./api/services/object-storage-r2-binding"

type D1Statement = {
  all: () => Promise<{ results?: Array<Record<string, unknown>> }>
  run: () => Promise<unknown>
  raw: () => Promise<Array<Array<unknown>>>
  first: <T = unknown>() => Promise<T | null>
}

export type D1Binding = {
  prepare: (query: string) => D1Statement & {
    bind: (...params: Array<unknown>) => D1Statement
  }
}

export type WorkerBindings = {
  readonly DB?: D1Binding
  readonly FILES?: R2BucketBinding
  readonly BROWSER?: BrowserRunBinding
  readonly [key: string]: unknown
}

export type WorkerBindingsWithDb = WorkerBindings & { readonly DB: D1Binding }

export const missingD1BindingMessage = "Missing D1 binding DB. Bind the teacher-exam D1 database to this Worker."

export function hasD1Binding(env: WorkerBindings): env is WorkerBindingsWithDb {
  const db = env.DB as { prepare?: unknown } | undefined
  return typeof db === "object" && db !== null && typeof db.prepare === "function"
}

export function applyWorkerEnv(env: WorkerBindings): void {
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      process.env[key] = value
    }
  }
  process.env["DATABASE_URL"] = "d1"
}
