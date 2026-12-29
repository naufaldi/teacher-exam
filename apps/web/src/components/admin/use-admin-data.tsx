import { Button } from "@teacher-exam/ui"
import { Data, Either, Match } from "effect"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import type { ApiClientFailure } from "../../lib/api-errors"
import { clientErrorMessage } from "../../lib/api-errors"

export type AdminLoad<A> = Data.TaggedEnum<{
  Loading: {}
  Ready: { readonly data: A }
  Failed: { readonly message: string }
}>

interface AdminLoadDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: AdminLoad<this["A"]>
}

export const AdminLoad = Data.taggedEnum<AdminLoadDefinition>()

export function useAdminData<A>(load: () => Promise<Either.Either<A, ApiClientFailure>>, key: string) {
  const [state, setState] = useState<AdminLoad<A>>(AdminLoad.Loading())
  const [version, setVersion] = useState(0)
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let active = true
    setState(AdminLoad.Loading())
    void loadRef.current().then((result) => {
      if (!active) return
      setState(
        Either.match(result, {
          onLeft: (err) => AdminLoad.Failed({ message: clientErrorMessage(err) }),
          onRight: (data) => AdminLoad.Ready({ data })
        })
      )
    })
    return () => {
      active = false
    }
  }, [key, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { state, reload }
}

export interface AdminPageResult<A> {
  readonly items: ReadonlyArray<A>
  readonly nextOffset: number | null
}

type PageLoad<A> = { readonly key: string; readonly load: AdminLoad<AdminPageResult<A>> }

export function useAdminPages<A>(
  load: (offset: number) => Promise<Either.Either<AdminPageResult<A>, ApiClientFailure>>,
  key: string
) {
  const [page, setPage] = useState<PageLoad<A>>({ key, load: AdminLoad.Loading() })
  const [moreError, setMoreError] = useState("")
  const [loadingMore, setLoadingMore] = useState(false)
  const loadRef = useRef(load)
  loadRef.current = load
  const generation = useRef(0)
  const loadedCount = useRef(0)

  const nextGeneration = useCallback(() => ++generation.current, [])

  const fetchThrough = useCallback(async (count: number, current: number) => {
    let items: ReadonlyArray<A> = []
    let offset = 0
    for (;;) {
      const result: Either.Either<AdminPageResult<A>, ApiClientFailure> = await loadRef.current(offset)
      if (generation.current !== current || Either.isLeft(result)) return result
      items = [...items, ...result.right.items]
      const next = result.right.nextOffset
      if (next === null || items.length >= count) return Either.right({ items, nextOffset: next })
      offset = next
    }
  }, [])

  const refresh = useCallback((count: number, showLoading: boolean) => {
    const current = nextGeneration()
    setMoreError("")
    setLoadingMore(false)
    if (showLoading) setPage({ key, load: AdminLoad.Loading() })
    void fetchThrough(count, current).then((result) => {
      if (generation.current !== current) return
      Either.match(result, {
        onLeft: (err) => setPage({ key, load: AdminLoad.Failed({ message: clientErrorMessage(err) }) }),
        onRight: (data) => {
          loadedCount.current = data.items.length
          setPage({ key, load: AdminLoad.Ready({ data }) })
        }
      })
    })
  }, [fetchThrough, key, nextGeneration])

  useEffect(() => {
    loadedCount.current = 0
    refresh(1, true)
    return () => {
      nextGeneration()
    }
  }, [nextGeneration, refresh])

  const reload = useCallback(() => refresh(Math.max(loadedCount.current, 1), false), [refresh])

  const current: AdminLoad<AdminPageResult<A>> = page.key === key ? page.load : AdminLoad.Loading()
  const state: AdminLoad<ReadonlyArray<A>> = Match.value(current).pipe(
    Match.tag("Ready", ({ data }) => AdminLoad.Ready({ data: data.items })),
    Match.tag("Loading", () => AdminLoad.Loading()),
    Match.tag("Failed", ({ message }) => AdminLoad.Failed({ message })),
    Match.exhaustive
  )
  const nextOffset = current._tag === "Ready" ? current.data.nextOffset : null

  const loadMore = useCallback(async () => {
    if (nextOffset === null) return
    const started = generation.current
    setLoadingMore(true)
    setMoreError("")
    const result = await loadRef.current(nextOffset)
    if (generation.current !== started) return
    setLoadingMore(false)
    Either.match(result, {
      onLeft: (err) => setMoreError(clientErrorMessage(err)),
      onRight: (more) =>
        setPage((prev) =>
          Match.value(prev.load).pipe(
            Match.tag("Ready", ({ data }) => {
              const items = [...data.items, ...more.items]
              loadedCount.current = items.length
              return { key: prev.key, load: AdminLoad.Ready({ data: { items, nextOffset: more.nextOffset } }) }
            }),
            Match.orElse(() => prev)
          )
        )
    })
  }, [nextOffset])

  return { state, reload, nextOffset, loadMore, loadingMore, moreError }
}

export function LoadMore(
  { loadMore, loadingMore, moreError, nextOffset }: {
    readonly nextOffset: number | null
    readonly loadMore: () => Promise<void>
    readonly loadingMore: boolean
    readonly moreError: string
  }
) {
  if (nextOffset === null && moreError.length === 0) return null
  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      {moreError.length > 0 ? <p role="alert" className="text-body-sm text-danger-fg">{moreError}</p> : null}
      {nextOffset === null ?
        null :
        (
          <Button type="button" variant="secondary" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? "Memuat…" : "Muat lagi"}
          </Button>
        )}
    </div>
  )
}

export function renderLoad<A>(
  state: AdminLoad<A>,
  ready: (data: A) => ReactNode
): ReactNode {
  return Match.value(state).pipe(
    Match.tag("Loading", () => <p className="py-8 text-body-sm text-text-tertiary">Memuat…</p>),
    Match.tag(
      "Failed",
      ({ message }) => <p role="alert" className="py-8 text-body-sm text-danger-fg">Gagal memuat: {message}</p>
    ),
    Match.tag("Ready", ({ data }) => ready(data)),
    Match.exhaustive
  )
}
