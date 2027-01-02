import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"
import { samplePdf } from "../../__test__/jobs-fixture"
import { sessionCookie, withRealAuth } from "../../__test__/real-auth"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { logInfo, logWarn } from "../../lib/server-log"
import { createBridgeServer } from "../bridge/create-bridge-server"
import { disposeDatabase, startDatabase } from "../services/bootstrap-db"

const WEB = "https://ujian-sekolah.naufaldi.com"
const EVIL = "https://evil.example.com"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function startBridge(httpApiHandler = async (_: Request) => new Response("api", { status: 418 })) {
  vi.stubEnv("APP_URL", WEB)
  vi.stubEnv("BETTER_AUTH_URL", "https://api-ujian-sekolah.naufaldi.com")
  const { server } = createBridgeServer({
    port: 0,
    authHandler: async () => Response.json({ auth: true }),
    httpApiHandler,
    disposeHttpApi: async () => undefined
  })
  await once(server, "listening")
  onTestFinished(() => void server.close())
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return (path: string, method = "GET", headers: Record<string, string> = {}, body?: FormData) =>
    fetch(base + path, { method, headers: { origin: WEB, ...headers }, ...(body ? { body } : {}) })
}

const cors = (res: Response) => [res.status, res.headers.get("access-control-allow-origin")]

it("routes auth, PDF uploads and the API, adding CORS only for the trusted origin", async () => {
  const app = await withRealAuth(createTestApp())
  app.store.exec(
    "CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash text, created_at numeric); INSERT INTO __drizzle_migrations VALUES (1, 'x', 9999999999999)"
  )
  vi.stubEnv("DATABASE_URL", app.store.name)
  vi.stubEnv("OBJECT_STORAGE_BACKEND", "memory")
  await startDatabase()
  onTestFinished(() => disposeDatabase())
  const call = await startBridge()

  const preflight = await call("/api/auth/sign-in/social", "OPTIONS", {
    "access-control-request-headers": "content-type"
  })
  expect(cors(preflight)).toEqual([204, WEB])
  expect(preflight.headers.get("access-control-allow-methods")).toContain("POST")
  expect(preflight.headers.get("access-control-allow-headers")).toBe("content-type")
  expect(cors(await call("/api/auth/sign-in/social", "OPTIONS", { origin: EVIL }))).toEqual([204, null])
  const auth = await call("/api/auth/get-session")
  expect(cors(auth)).toEqual([200, WEB])
  expect(auth.headers.get("content-type")).toBe("application/json")
  expect(cors(await call("/api/auth/get-session", "GET", { origin: EVIL }))).toEqual([200, null])

  const anonymous = await call("/api/pdf-uploads")
  expect(cors(anonymous)).toEqual([401, WEB])
  expect(anonymous.headers.get("access-control-allow-credentials")).toBe("true")
  expect(anonymous.headers.get("vary")).toContain("Origin")
  expect(cors(await call("/api/pdf-uploads", "GET", { origin: EVIL }))).toEqual([401, null])

  const me = { cookie: await sessionCookie(app, "teacher") }
  const form = new FormData()
  form.set("file", new File([samplePdf], "materi.pdf", { type: "application/pdf" }))
  const created = await call("/api/pdf-uploads", "POST", me, form)
  expect(cors(created)).toEqual([201, WEB])
  const { id } = await created.json() as { id: string }
  const detail = `/api/pdf-uploads/${id}`
  expect(await (await call("/api/pdf-uploads", "GET", me)).json()).toMatchObject({ items: [{ id }] })
  expect(await (await call(detail, "GET", me)).json()).toMatchObject({ id, status: "ready" })
  for (const path of ["/api/pdf-uploads", detail]) expect(cors(await call(path, "OPTIONS"))).toEqual([204, WEB])
  expect(cors(await call(detail, "DELETE", me))).toEqual([204, WEB])

  for (const [path, method] of [["/api/me", "GET"], ["/api/pdf-uploads", "PUT"], [detail, "PATCH"]]) {
    expect(cors(await call(path!, method))).toEqual([418, null])
  }
  expect((await call("/health")).status).toBe(404)
})

it("logs unhandled request errors as structured JSON in production and readable lines elsewhere", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {})
  const call = await startBridge(() => Promise.reject(new Error("downstream blew up")))
  vi.stubEnv("NODE_ENV", "production")
  expect((await call("/api/bank")).status).toBe(500)
  expect(JSON.parse(String(errors.mock.calls[0]?.[0]))).toMatchObject({
    level: "error",
    msg: "bridge.unhandled_request",
    service: "teacher-exam-api",
    time: expect.any(String),
    extra: { cause: "downstream blew up", method: "GET", url: "/api/bank" }
  })

  vi.stubEnv("NODE_ENV", "development")
  const info = vi.spyOn(console, "log").mockImplementation(() => {})
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  logInfo("listening", { port: 3001 })
  logWarn("slow_query")
  expect(info.mock.calls).toEqual([[
    expect.stringMatching(/^\[teacher-exam-api\] INFO \S+ listening \{"port":3001\}$/)
  ]])
  expect(warn.mock.calls).toEqual([[expect.stringMatching(/^\[teacher-exam-api\] WARN \S+ slow_query$/)]])
})
