import { useToast } from "@teacher-exam/ui"
import { useState } from "react"
import type { ApiResult } from "../../hooks/use-api-data.js"
import { unwrapApiEither } from "../../lib/api.js"

type Outcome<A> = {
  failure: string
  success?: string
  onDone?: (value: A) => void
  onFail?: () => void
  describe?: (err: unknown) => string
}

/** Message shown under a failed Review action. */
export const errorText = (err: unknown) => (err instanceof Error ? err.message : "Coba lagi.")

/** Returns a runner that settles a Review request and reports the outcome with toasts. */
export function useReviewRequest() {
  const { toast } = useToast()
  return async <A>(request: ApiResult<A>, { describe = errorText, failure, onDone, onFail, success }: Outcome<A>) => {
    try {
      const value = unwrapApiEither(await request)
      onDone?.(value)
      if (success !== undefined) toast({ variant: "success", title: success })
      return true
    } catch (err) {
      onFail?.()
      toast({ variant: "error", title: failure, description: describe(err) })
      return false
    }
  }
}

/** Like `useReviewRequest`, also tracking which request is in flight. */
export function useReviewAction() {
  const request = useReviewRequest()
  const [busyKey, setBusyKey] = useState<string | null>(null)

  async function run<A>(pending: ApiResult<A>, outcome: Outcome<A>, key = "default") {
    setBusyKey(key)
    const ok = await request(pending, outcome)
    setBusyKey(null)
    return ok
  }

  return { busy: busyKey !== null, busyKey, run }
}

/** Copy of `ids` with `id` added or removed. */
export function withId(ids: ReadonlySet<string>, id: string, present = true): Set<string> {
  const next = new Set(ids)
  if (present) next.add(id)
  else next.delete(id)
  return next
}
