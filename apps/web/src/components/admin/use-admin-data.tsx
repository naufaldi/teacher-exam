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
