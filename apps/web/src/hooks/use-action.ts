import { useToast } from "@teacher-exam/ui"
import { Either } from "effect"
import { useState } from "react"
import { type ApiClientFailure, clientErrorMessage } from "../lib/api-errors.js"

type Task<A> = () => Promise<A | Either.Either<A, ApiClientFailure>>
type OnSuccess<A> = (data: A) => void | Promise<void>
type ErrorMessage = string | ((err: unknown) => string)
type Toast = { title: string; description?: string }

async function settle<A>(task: Task<A>, fallback: ErrorMessage): Promise<Either.Either<A, string>> {
  const describe = (err: unknown, message: string) => (typeof fallback === "function" ? fallback(err) : message)
  try {
    const result = await task()
    if (!Either.isEither(result)) return Either.right(result as A)
    return Either.mapLeft(
      result as Either.Either<A, ApiClientFailure>,
      (err) => describe(err, clientErrorMessage(err))
    )
  } catch (err) {
    return Either.left(describe(err, err instanceof Error ? err.message : String(fallback)))
  }
}

/** Error mapping that always reports `message`. */
export const fixedError = (message: string) => () => message

/**
 * Runs an action, tracking `pending` and exposing failures as inline `error`.
 * `fallback` covers non-Error throws; a function maps every failure.
 */
export function useAction(fallback: ErrorMessage = "") {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run<A>(task: Task<A>, onSuccess?: OnSuccess<A>) {
    setPending(true)
    setError(null)
    const result = await settle(task, fallback)
    setPending(false)
    if (Either.isLeft(result)) setError(result.left)
    else await onSuccess?.(result.right)
  }

  return { pending, error, setError, run }
}

type ToastActionOptions<A, K> = {
  success?: string | ((data: A) => Toast)
  error?: ErrorMessage
  onSuccess?: OnSuccess<A>
  key?: K
}

/** Runs an action, tracking `pending` (and `pendingKey` when keyed) and reporting the outcome with toasts. */
export function useToastAction<K extends string = string>() {
  const { toast } = useToast()
  const [pendingKey, setPendingKey] = useState<K | null>(null)
  const fail = (title: string) => toast({ variant: "error", title })

  async function run<A>(task: Task<A>, { error = "", key, onSuccess, success }: ToastActionOptions<A, K>) {
    setPendingKey(key ?? ("default" as K))
    const result = await settle(task, error)
    setPendingKey(null)
    if (Either.isLeft(result)) return fail(result.left)
    if (typeof success === "string") toast({ variant: "success", title: success })
    else if (success !== undefined) toast(success(result.right))
    await onSuccess?.(result.right)
  }

  return { pending: pendingKey !== null, pendingKey, run, fail }
}
