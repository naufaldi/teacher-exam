import {
  type AnyRoute,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider
} from "@tanstack/react-router"
import { ToastProvider } from "@teacher-exam/ui"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, vi } from "vitest"
import { clearSessionCache } from "../lib/api/cache"
import { examDraftStore } from "../lib/exam-draft-store"

export type ApiCall = { route: string; query: URLSearchParams; body: any }
type Reply = unknown
export type FakeApi = Record<string, Reply | ((call: ApiCall) => Reply | Promise<Reply>)>

const toResponse = (reply: Reply): Response =>
  reply instanceof Response
    ? reply.clone()
    : reply === undefined
    ? new Response(null, { status: 204 })
    : Response.json(reply)

/** Error reply in the shape the API client reads. */
export const apiError = (status: number, message = "boom", code = "UNKNOWN") =>
  Response.json({ message, code }, { status })

/** Reply that rejects like a dropped connection. */
export const offline = () => Promise.reject(new TypeError("Failed to fetch"))

/** Handler that answers with each reply in turn and then repeats the last one. */
export function sequence(...replies: Array<Reply>) {
  return (call: ApiCall) => {
    const reply = replies.length > 1 ? replies.shift() : replies[0]
    return typeof reply === "function" ? reply(call) : reply
  }
}

/** Handler whose reply stays pending until `resolve` is called. */
export function deferred() {
  let resolve!: (reply: Reply) => void
  const promise = new Promise<Reply>((done) => (resolve = done))
  return { handler: () => promise, resolve }
}

let handle: typeof fetch = globalThis.fetch
globalThis.fetch = (input, init) => handle(input, init)

/**
 * Answers `fetch` from a table of `"METHOD /api/path"` replies and records every call.
 * Import this module before the route so clients that capture `fetch` on import are covered.
 */
export function mockApi(routes: FakeApi) {
  const calls: Array<ApiCall> = []
  clearSessionCache()
  vi.spyOn(console, "info").mockImplementation(() => undefined)
  handle = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost")
    const route = `${init?.method ?? "GET"} ${url.pathname}`
    const call = { route, query: url.searchParams, body: typeof init?.body === "string" ? JSON.parse(init.body) : null }
    calls.push(call)
    if (!(route in routes)) return toResponse(apiError(404, `No fake API route for ${route}`))
    const reply = routes[route]
    return toResponse(typeof reply === "function" ? await reply(call) : reply)
  }
  return {
    routes,
    calls,
    /** Request bodies sent to `route`, one per call. */
    sent: (route: string): Array<any> => calls.filter((call) => call.route === route).map((call) => call.body)
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.localStorage.clear()
  window.sessionStorage.clear()
  clearSessionCache()
  examDraftStore.reset()
})

type RenderOptions = { path?: string; context?: Record<string, unknown> }

/**
 * Renders a file route inside a real memory router backed by a fake API.
 * Pass `path` (e.g. `/ujian/$code`) when the route has params; other paths render an empty page.
 */
export async function renderRoute(route: AnyRoute, url: string, api: FakeApi = {}, options: RenderOptions = {}) {
  const fake = mockApi({ ...api })
  window.scrollTo = vi.fn()
  Element.prototype.scrollIntoView = vi.fn()
  const root = createRootRoute({ beforeLoad: () => options.context ?? {} })
  const path = options.path ?? url.split("?")[0]!
  route.update({ id: path, path, getParentRoute: () => root } as any)
  const elsewhere = createRoute({ getParentRoute: () => root, path: "$", component: () => null })
  const router = createRouter({
    routeTree: root.addChildren([route, elsewhere]),
    history: createMemoryHistory({ initialEntries: [url] }),
    defaultPendingMinMs: 0,
    defaultStaleTime: Infinity
  })
  await router.load()
  const view = render(
    <ToastProvider>
      <RouterProvider router={router as any} />
    </ToastProvider>
  )
  return { ...fake, ...view, router }
}

type Matcher = string | RegExp

export const button = (name: Matcher, scope: HTMLElement = document.body) => within(scope).getByRole("button", { name })

/** Clicks the button with this accessible name, waiting for it to appear. */
export async function click(name: Matcher, scope: HTMLElement = document.body) {
  fireEvent.click(await within(scope).findByRole("button", { name }))
}

/** Sets the value of the field with this label. */
export function fill(label: Matcher, value: string, scope: HTMLElement = document.body) {
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } })
}

/** Picks an option in a Radix select. */
export async function choose(name: Matcher, option: Matcher) {
  fireEvent.click(screen.getByRole("combobox", { name }))
  fireEvent.click(await screen.findByRole("option", { name: option }))
}
