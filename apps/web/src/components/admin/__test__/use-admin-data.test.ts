import { act, renderHook, waitFor } from "@testing-library/react"
import { Either } from "effect"
import { expect, it, vi } from "vitest"
import { useAdminPages } from "../use-admin-data"

const apiOk = <T>(value: T) => Promise.resolve(Either.right(value))

it.each(["unmount", "search"])("stops an in-flight multi-page reload on %s", async (action) => {
  const firstPage = { items: ["A"], nextOffset: 1 }
  let release = () => {}
  const pending = new Promise<Either.Either<typeof firstPage>>((done) => {
    release = () => done(Either.right(firstPage))
  })
  const load = vi.fn((offset: number) => apiOk(offset === 0 ? firstPage : { items: ["B"], nextOffset: null }))
  const search = vi.fn(() => apiOk({ items: ["C"], nextOffset: null }))
  const { rerender, result, unmount } = renderHook(
    (key) => useAdminPages(key === "all" ? load : search, key),
    { initialProps: "all" }
  )
  await waitFor(() => expect(result.current.nextOffset).toBe(1))
  await act(() => result.current.loadMore())
  expect(result.current.state).toMatchObject({ data: ["A", "B"] })
  load.mockReturnValueOnce(pending)
  act(() => result.current.reload())

  if (action === "unmount") unmount()
  else rerender("filtered")
  await act(async () => release())

  expect(load.mock.calls).toEqual([[0], [1], [0]])
  if (action === "search") {
    expect(search.mock.calls).toEqual([[0]])
    expect(result.current.state).toMatchObject({ data: ["C"] })
  }
})
