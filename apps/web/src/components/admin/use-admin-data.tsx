import { Button } from "@teacher-exam/ui"
import { Either } from "effect"
import { type ReactNode, useCallback, useRef } from "react"
import { useAction } from "../../hooks/use-action"
import { type ApiData, type ApiResult, useApiData } from "../../hooks/use-api-data"

export interface AdminPageResult<A> {
  readonly items: ReadonlyArray<A>
  readonly nextOffset: number | null
}

/** Loads one admin resource; `reload` shows the loading state again. */
export function useAdminData<A>(load: (() => ApiResult<A>) | null, key: string) {
  const { reload, ...state } = useApiData(load, { key })
  return { state, reload: () => void reload(true) }
}

/** Paged admin list; `reload` silently refetches every page already shown. */
export function useAdminPages<A>(load: (offset: number) => ApiResult<AdminPageResult<A>>, key: string) {
  const generation = useRef(0)
  const loaded = useRef({ key, count: 0 })
  const more = useAction()
  const { setError } = more

  const { data, error, reload: refetch, update } = useApiData(
    async (isCurrent) => {
      generation.current++
      setError(null)
      const count = loaded.current.key === key ? loaded.current.count : 0
      loaded.current = { key, count }
      let items: ReadonlyArray<A> = []
      let offset = 0
      for (;;) {
        const result = await load(offset)
        if (!isCurrent() || Either.isLeft(result)) return result
        items = [...items, ...result.right.items]
        const next = result.right.nextOffset
        if (next === null || items.length >= count) return Either.right({ items, nextOffset: next })
        offset = next
      }
    },
    { key, latestOnly: true, onLoad: (page) => (loaded.current = { key, count: page.items.length }) }
  )

  const reload = useCallback(() => void refetch(), [refetch])
  const page = error === null ? data : null
  const state: ApiData<ReadonlyArray<A>> = { data: page?.items ?? null, error }
  const nextOffset = page?.nextOffset ?? null

  const loadMore = async () => {
    if (page === null || nextOffset === null) return
    const started = generation.current
    await more.run(
      async () => {
        const result = await load(nextOffset)
        return generation.current === started ? result : null
      },
      (next) => {
        if (next === null) return
        const items = [...page.items, ...next.items]
        loaded.current = { key, count: items.length }
        update(() => ({ items, nextOffset: next.nextOffset }))
      }
    )
  }

  return { state, reload, nextOffset, loadMore, loadingMore: more.pending, moreError: more.error ?? "" }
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

export function renderLoad<A>({ data, error }: ApiData<A>, ready: (data: A) => ReactNode): ReactNode {
  if (error !== null) return <p role="alert" className="py-8 text-body-sm text-danger-fg">Gagal memuat: {error}</p>
  if (data === null) return <p className="py-8 text-body-sm text-text-tertiary">Memuat…</p>
  return ready(data)
}
