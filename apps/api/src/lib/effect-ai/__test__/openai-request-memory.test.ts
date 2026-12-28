import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { afterEach, describe, expect, it } from "vitest"
import { completeOpenAiParts, type OpenAiCompletionRequest } from "../openai-responses"

setFlagsFromString("--expose-gc")
const forceGc = runInNewContext("gc") as () => void

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

function bodyBytes(body: BodyInit | null | undefined): Uint8Array {
  if (typeof body === "string") return new TextEncoder().encode(body)
  if (body instanceof Uint8Array) return body
  throw new Error(`unexpected body type ${Object.prototype.toString.call(body)}`)
}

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

function captureBodies(onCall?: (init: RequestInit | undefined) => void) {
  const bodies: Array<Uint8Array> = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    onCall?.(init)
    bodies.push(Uint8Array.from(bodyBytes(init?.body)))
    return okResponse()
  }) as typeof fetch
  return bodies
}

function syntheticPdf(size: number): Buffer {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff
  bytes.write("%PDF-1.7", 0, "latin1")
  return bytes
}

const baseRequest = {
  apiKey: "sk-test",
  apiUrl: "https://proxy.example/v1",
  model: "gpt-6-luna",
  maxOutputTokens: 100
} as const

describe("OpenAI Responses PDF request body", () => {
  it("sends exactly the bytes of the JSON payload for every remainder of the PDF length", async () => {
    for (const size of [0, 1, 2, 3, 4, 5, 49_151, 49_152, 49_153, 100_001]) {
      const pdf = syntheticPdf(size)
      const bodies = captureBodies()
      await completeOpenAiParts({
        ...baseRequest,
        system: "Kamu guru \"SD\" — buat soal ✓",
        userText: "Topik: pecahan\nbaris\u2028baru",
        files: [{ mediaType: "application/pdf", data: pdf }]
      })
      const expected = JSON.stringify({
        model: "gpt-6-luna",
        max_output_tokens: 100,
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
      })
      expect(Buffer.from(bodies[0]!).equals(Buffer.from(expected, "utf8"))).toBe(true)
    }
  })

  it("keeps file order, file names, the JSON schema and the cache key in the sent bytes", async () => {
    const first = syntheticPdf(10)
    const second = syntheticPdf(11)
    const bodies = captureBodies()
    const request: OpenAiCompletionRequest = {
      ...baseRequest,
      apiUrl: "https://api.openai.com/v1",
      promptCacheKey: "teacher-exam:gpt-6-luna:abc:3",
      system: "sys",
      userText: "user",
      files: [
        { mediaType: "application/pdf", fileName: "bab-1.pdf", data: first },
        { mediaType: "application/pdf", data: second }
      ],
      jsonSchema: { name: "exam_questions", schema: { type: "object" } }
    }
    await completeOpenAiParts(request)
    const expected = JSON.stringify({
      model: "gpt-6-luna",
      max_output_tokens: 100,
      store: false,
      input: [
        { role: "system", content: [{ type: "input_text", text: "sys" }] },
        {
          role: "user",
          content: [
            {
              type: "input_file",
              filename: "bab-1.pdf",
              file_data: "data:application/pdf;base64," + first.toString("base64")
            },
            {
              type: "input_file",
              filename: "materi.pdf",
              file_data: "data:application/pdf;base64," + second.toString("base64")
            },
            { type: "input_text", text: "user" }
          ]
        }
      ],
      prompt_cache_key: "teacher-exam:gpt-6-luna:abc:3",
      text: { format: { type: "json_schema", name: "exam_questions", schema: { type: "object" }, strict: true } }
    })
    expect(Buffer.from(bodies[0]!).toString("utf8")).toBe(expected)
  })

  it("still rejects non-PDF file parts", async () => {
    captureBodies()
    await expect(
      completeOpenAiParts({
        ...baseRequest,
        system: "s",
        userText: "u",
        files: [{ mediaType: "image/png", data: syntheticPdf(4) }]
      })
    ).rejects.toThrow("Unsupported OpenAI file media type: image/png")
  })

  it("holds one body-sized buffer, not extra full-size copies, while a 10 MB PDF is in flight", async () => {
    const pdf = syntheticPdf(10 * 1024 * 1024)
    const live = () => {
      forceGc()
      const usage = process.memoryUsage()
      return usage.heapUsed + usage.external
    }
    let inFlightGrowth = Number.NaN
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      inFlightGrowth = live() - before
      bodyBytes(init?.body)
      return okResponse()
    }) as typeof fetch
    const before = live()
    await completeOpenAiParts({
      ...baseRequest,
      system: "s",
      userText: "u",
      files: [{ mediaType: "application/pdf", data: pdf }]
    })
    const mb = inFlightGrowth / (1024 * 1024)
    expect(mb).toBeGreaterThan(8)
    expect(mb).toBeLessThan(20)
  })
})
