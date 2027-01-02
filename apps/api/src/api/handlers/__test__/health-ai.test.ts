import { execFile } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createTestApp, type TestApp } from "../../../__test__/sqlite-test-app"
import { stampSocketPeer } from "../../middleware/ip-rate-limit"

const ok = { status: "ok", provider: "openai", model: "gpt-6-luna" }
const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json({ model: "gpt-6-luna" }))
let app: TestApp

beforeEach(() => {
  vi.stubGlobal("fetch", fetchImpl)
  vi.stubEnv("AI_PROVIDER", "openai")
  vi.stubEnv("OPENAI_API_KEY", "test-openai-key")
  vi.stubEnv("AI_MODEL", "gpt-6-luna")
  app = createTestApp()
})
afterEach(() => {
  fetchImpl.mockClear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function probe(remoteAddress: string | undefined) {
  const headers = new Headers({ "x-teacher-exam-peer": "127.0.0.1" })
  stampSocketPeer(headers, remoteAddress)
  return app.get("/health/ai-live", { as: null, headers: Object.fromEntries(headers) })
}

async function deploySmokeCheck(status: number, body: unknown) {
  const script = readFileSync(new URL("../../../../../../scripts/ai-live-smoke.sh", import.meta.url), "utf8")
  const server = createServer((_req, res) => res.writeHead(status).end(JSON.stringify(body))).listen(0, "127.0.0.1")
  await once(server, "listening")
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health/ai-live`
  const source = /node -e '([^']+)'/.exec(script)![1]!.replaceAll("http://127.0.0.1:3001/api/health/ai-live", url)
  try {
    return await new Promise((resolve) =>
      execFile(process.execPath, ["-e", source], (error, _out, stderr) => resolve({ code: error?.code ?? 0, stderr }))
    )
  } finally {
    server.close()
  }
}

it("reports health and AI key presence publicly without calling the provider", async () => {
  expect((await app.get("/health", { as: null })).body).toEqual({
    status: "ok",
    service: "teacher-exam-api",
    timestamp: expect.any(String)
  })
  expect(await app.get("/health/ai", { as: null })).toMatchObject({ status: 200, body: { ...ok, keyConfigured: true } })
  vi.stubEnv("OPENAI_API_KEY", "")
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-present")
  expect((await app.get("/health/ai", { as: null })).body).toEqual({ ...ok, keyConfigured: false })
  expect(fetchImpl).not.toHaveBeenCalled()
})

it("probes the provider only from a loopback socket, ignoring a spoofed peer header", async () => {
  for (const peer of ["10.0.0.5", undefined]) {
    expect(await probe(peer)).toMatchObject({
      status: 403,
      body: { error: "Forbidden", message: "AI live health is only available from inside the API container." }
    })
  }
  expect(fetchImpl).not.toHaveBeenCalled()
  for (const peer of ["127.0.0.1", "::ffff:127.0.0.1"]) {
    const res = await probe(peer)
    expect(res.status).toBe(200)
    expect(res.body).toEqual(ok)
  }
  expect(fetchImpl).toHaveBeenCalledTimes(2)
  const [url, init] = fetchImpl.mock.calls[0]!
  expect(String(url)).toBe("https://api.openai.com/v1/responses")
  expect(JSON.parse(String(init?.body))).toEqual({
    model: "gpt-6-luna",
    input: "ping",
    max_output_tokens: 16,
    store: false
  })
})

it("fails the deploy smoke step when the provider rejects the API key", async () => {
  const error = { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" }
  fetchImpl.mockImplementationOnce(async () => Response.json({ error }, { status: 401 }))
  const res = await probe("127.0.0.1")
  expect(res.status).toBe(502)
  expect(res.body).toEqual({
    _tag: "ApiAiGenerationError",
    error: "AI generation failed",
    message: "Penyedia AI menolak generate (HTTP 401)."
  })
  const [failed, passed] = await Promise.all([deploySmokeCheck(502, res.body), deploySmokeCheck(200, ok)])
  expect(failed).toMatchObject({ code: 1, stderr: expect.stringContaining("502") })
  expect(passed).toMatchObject({ code: 0 })
})
