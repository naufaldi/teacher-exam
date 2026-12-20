export type WorkerBindings = {
  readonly DB: {
    prepare: (query: string) => {
      bind: (...params: Array<unknown>) => {
        all: () => Promise<{ results?: Array<Record<string, unknown>> }>
        run: () => Promise<unknown>
        raw: () => Promise<Array<Array<unknown>>>
        first: <T = unknown>() => Promise<T | null>
      }
      all: () => Promise<{ results?: Array<Record<string, unknown>> }>
      run: () => Promise<unknown>
      raw: () => Promise<Array<Array<unknown>>>
      first: <T = unknown>() => Promise<T | null>
    }
  }
  readonly BROWSER?: {
    quickAction: (action: "pdf", input: { html: string }) => Promise<Response>
  }
  readonly [key: string]: unknown
}

export function applyWorkerEnv(env: WorkerBindings): void {
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      process.env[key] = value
    }
  }
  process.env["DATABASE_URL"] ??= "d1"
  process.env["OBJECT_STORAGE_BACKEND"] ??= "memory"
}
