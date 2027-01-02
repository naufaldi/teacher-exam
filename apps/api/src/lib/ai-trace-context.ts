import { AsyncLocalStorage } from "node:async_hooks"

/** Holds the AI trace active for the current async context, including code run outside the Effect runtime. */
export const aiTraceStorage = new AsyncLocalStorage<{ readonly traceId: string }>()

/** Trace id of the active AI trace, if any. */
export function activeAiTraceId(): string | undefined {
  return aiTraceStorage.getStore()?.traceId
}
