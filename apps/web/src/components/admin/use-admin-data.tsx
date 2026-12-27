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

export function useAdminPages<A>(
  load: (offset: number) => Promise<Either.Either<AdminPageResult<A>, ApiClientFailure>>,
  key: string
) {
  const [extra, setExtra] = useState<{ key: string; items: ReadonlyArray<A>; nextOffset: number | null } | null>(null)
  const [moreError, setMoreError] = useState("")
  const [loadingMore, setLoadingMore] = useState(false)
  const loadRef = useRef(load)
  loadRef.current = load
  const first = useAdminData(() => loadRef.current(0), key)
  const firstReload = first.reload

  const reload = useCallback(() => {
    setExtra(null)
    setMoreError("")
    firstReload()
  }, [firstReload])

  const state: AdminLoad<ReadonlyArray<A>> = Match.value(first.state).pipe(
    Match.tag(
      "Ready",
      ({ data }) => AdminLoad.Ready({ data: extra?.key === key ? [...data.items, ...extra.items] : data.items })
    ),
    Match.tag("Loading", () => AdminLoad.Loading()),
    Match.tag("Failed", ({ message }) => AdminLoad.Failed({ message })),
    Match.exhaustive
  )
  const firstNext = first.state._tag === "Ready" ? first.state.data.nextOffset : null
  const nextOffset = extra?.key === key ? extra.nextOffset : firstNext

  const loadMore = useCallback(async () => {
    if (nextOffset === null) return
    setLoadingMore(true)
    setMoreError("")
    const result = await loadRef.current(nextOffset)
    setLoadingMore(false)
    Either.match(result, {
      onLeft: (err) => setMoreError(clientErrorMessage(err)),
      onRight: (more) =>
        setExtra((prev) => ({
          key,
          items: [...(prev?.key === key ? prev.items : []), ...more.items],
          nextOffset: more.nextOffset
        }))
    })
  }, [key, nextOffset])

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
