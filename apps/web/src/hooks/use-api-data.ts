import { Either } from "effect"
import { useCallback, useEffect, useRef, useState } from "react"
import { type ApiClientFailure, clientErrorMessage } from "../lib/api-errors.js"

export type ApiResult<A> = Promise<Either.Either<A, ApiClientFailure>>

export type ApiData<A> = { readonly data: A | null; readonly error: string | null }

type Options<A> = {
  key?: string
  onLoad?: (data: A) => void
  onError?: (message: string) => void
  latestOnly?: boolean
}

const PENDING = { data: null, error: null }

/**
 * Loads API data on mount and whenever `key` changes; a `null` loader skips loading.
 * `reload` keeps the current result until the next one arrives, unless called with `reset`.
 * With `latestOnly`, a reload also discards the result of any earlier request.
 */
export function useApiData<A>(
  load: ((isCurrent: () => boolean) => ApiResult<A>) | null,
  { key = "", latestOnly = false, onError, onLoad }: Options<A> = {}
) {
  const [state, setState] = useState<ApiData<A> & { key: string }>({ ...PENDING, key })
  const latest = useRef({ load, key, latestOnly, onLoad, onError })
  latest.current = { load, key, latestOnly, onLoad, onError }
  const generation = useRef(0)
  const cancel = useCallback(() => void ++generation.current, [])
  const enabled = load !== null

  const reload = useCallback(async (reset = false) => {
    const { key: started, latestOnly: exclusive, load: fetchData } = latest.current
    if (fetchData === null) return
    if (exclusive) cancel()
    const id = generation.current
    const isCurrent = () => generation.current === id
    if (reset) setState({ ...PENDING, key: started })
    const result: Either.Either<A, string> = await fetchData(isCurrent).then(
      (reply) => Either.mapLeft(reply, (err) => clientErrorMessage(err)),
      (err: unknown) => Either.left(err instanceof Error ? err.message : "Gagal memuat data")
    )
    if (!isCurrent()) return
    if (Either.isRight(result)) {
      setState({ key: started, data: result.right, error: null })
      latest.current.onLoad?.(result.right)
    } else {
      const error = result.left
      setState((prev) => ({ key: started, data: prev.key === started ? prev.data : null, error }))
      latest.current.onError?.(error)
    }
  }, [cancel])

  useEffect(() => {
    if (enabled) void reload(true)
    return cancel
  }, [enabled, key, reload, cancel])

  const update = useCallback((change: (data: A) => A) => {
    setState((prev) => (prev.data === null ? prev : { ...prev, data: change(prev.data) }))
  }, [])

  const { data, error } = state.key === key ? state : PENDING
  return { data, error, loading: enabled && data === null && error === null, reload, update }
}
