import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { completeOpenAiParts } from "../openai-responses"

setFlagsFromString("--expose-gc")
const forceGc = runInNewContext("gc") as () => void

class FixedLengthStreamStandIn extends TransformStream<Uint8Array, Uint8Array> {
  static created: Array<number> = []
  constructor(expectedLength: number) {
    let seen = 0
    super({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > expectedLength) {
          controller.error(new Error("more bytes than the fixed length"))
          return
        }
        controller.enqueue(chunk)
      },
      flush(controller) {
        if (seen !== expectedLength) controller.error(new Error("fewer bytes than the fixed length"))
      }
    })
    FixedLengthStreamStandIn.created.push(expectedLength)
  }
}

const originalFetch = globalThis.fetch
const host = globalThis as { FixedLengthStream?: unknown }

beforeEach(() => {
  FixedLengthStreamStandIn.created = []
  host.FixedLengthStream = FixedLengthStreamStandIn
})

afterEach(() => {
  globalThis.fetch = originalFetch
  delete host.FixedLengthStream
})

function okResponse(): Response {
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  )
}

function syntheticPdf(size: number): Buffer {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff
  return bytes
}

const baseRequest = {
  apiKey: "sk-test",
  apiUrl: "https://api.openai.com/v1",
  model: "gpt-6-luna",
  maxOutputTokens: 100
} as const

describe("OpenAI Responses PDF request body on runtimes with FixedLengthStream", () => {
  it("streams exactly the JSON payload bytes with a fixed length equal to the body size", async () => {
    for (const size of [0, 1, 2, 3, 49_151, 49_152, 49_153, 100_001]) {
      const pdf = syntheticPdf(size)
      let sent: { body: Uint8Array; isStream: boolean; headers: unknown } | undefined
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const isStream = init?.body instanceof ReadableStream
        const body = new Uint8Array(await new Response(init?.body ?? null).arrayBuffer())
        sent = { body, isStream, headers: init?.headers }
        return okResponse()
      }) as typeof fetch
      await completeOpenAiParts({
        ...baseRequest,
        system: "Kamu guru \"SD\" — buat soal ✓",
        userText: "Topik: pecahan\nbaris\u2028baru",
        files: [{ mediaType: "application/pdf", data: pdf }]
      })
      const expected = Buffer.from(
        JSON.stringify({
          model: "gpt-6-luna",
          max_output_tokens: 100,
          store: false,
          input: [
            { role: "system", content: [{ type: "input_text", text: "Kamu guru \"SD\" — buat soal ✓" }] },
            {
              role: "user",
              content: [
                {
                  type: "input_file",
                  filename: "materi.pdf",
                  file_data: "data:application/pdf;base64," + pdf.toString("base64")
                },
                { type: "input_text", text: "Topik: pecahan\nbaris\u2028baru" }
              ]
            }
          ]
        }),
        "utf8"
      )
      expect(sent?.isStream).toBe(true)
      expect(Buffer.from(sent!.body).equals(expected)).toBe(true)
      expect(FixedLengthStreamStandIn.created.at(-1)).toBe(expected.byteLength)
      expect(sent?.headers).toEqual({ authorization: "Bearer sk-test", "content-type": "application/json" })
    }
  })

  it("keeps text-only requests as a plain string body", async () => {
    let body: unknown
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = init?.body
      return okResponse()
    }) as typeof fetch
    await completeOpenAiParts({ ...baseRequest, system: "s", userText: "u", files: [] })
    expect(body).toBe(
      JSON.stringify({
        model: "gpt-6-luna",
        max_output_tokens: 100,
        store: false,
        input: [
          { role: "system", content: [{ type: "input_text", text: "s" }] },
          { role: "user", content: [{ type: "input_text", text: "u" }] }
        ]
      })
    )
    expect(FixedLengthStreamStandIn.created).toEqual([])
  })

  it("does not hold a body-sized buffer before the provider reads a 10 MB PDF body", async () => {
    const pdf = syntheticPdf(10 * 1024 * 1024)
    const live = () => {
      forceGc()
      const usage = process.memoryUsage()
      return usage.heapUsed + usage.external + usage.arrayBuffers
    }
    let inFlightGrowth = Number.NaN
    let received = 0
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      inFlightGrowth = live() - before
      received = (await new Response(init?.body ?? null).arrayBuffer()).byteLength
      return okResponse()
    }) as typeof fetch
    const before = live()
    await completeOpenAiParts({
      ...baseRequest,
      system: "s",
      userText: "u",
      files: [{ mediaType: "application/pdf", data: pdf }]
    })
    expect(received).toBeGreaterThan(13 * 1024 * 1024)
    expect(inFlightGrowth / (1024 * 1024)).toBeLessThan(2)
  })

  it("keeps the exact-length buffered body for a custom provider base URL", async () => {
    const pdf = syntheticPdf(100_001)
    const calls: Array<{ url: string; isStream: boolean; body: Uint8Array }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const isStream = init?.body instanceof ReadableStream
      const body = new Uint8Array(await new Response(init?.body ?? null).arrayBuffer())
      calls.push({ url: String(input), isStream, body })
      return okResponse()
    }) as typeof fetch
    await completeOpenAiParts({
      ...baseRequest,
      apiUrl: "https://proxy.example/v1",
      system: "s",
      userText: "u",
      files: [{ mediaType: "application/pdf", data: pdf }]
    })
    const expected = Buffer.from(
      JSON.stringify({
        model: "gpt-6-luna",
        max_output_tokens: 100,
        input: [
          { role: "system", content: [{ type: "input_text", text: "s" }] },
          {
            role: "user",
            content: [
              {
                type: "input_file",
                filename: "materi.pdf",
                file_data: "data:application/pdf;base64," + pdf.toString("base64")
              },
              { type: "input_text", text: "u" }
            ]
          }
        ]
      }),
      "utf8"
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("https://proxy.example/v1/responses")
    expect(calls[0]?.isStream).toBe(false)
    expect(Buffer.from(calls[0]!.body).equals(expected)).toBe(true)
    expect(FixedLengthStreamStandIn.created).toEqual([])
  })

  it("stops producing body bytes when the provider cancels the upload", async () => {
    const pdf = syntheticPdf(10 * 1024 * 1024)
    let pulled = 0
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const reader = (init?.body as ReadableStream<Uint8Array>).getReader()
      const first = await reader.read()
      pulled += first.value?.byteLength ?? 0
      await reader.cancel(new Error("connection lost"))
      throw new TypeError("Network connection lost.")
    }) as typeof fetch
    await expect(
      completeOpenAiParts({
        ...baseRequest,
        system: "s",
        userText: "u",
        files: [{ mediaType: "application/pdf", data: pdf }]
      })
    ).rejects.toThrow("Network connection lost.")
    expect(pulled).toBeLessThan(1024 * 1024)
  })
})
