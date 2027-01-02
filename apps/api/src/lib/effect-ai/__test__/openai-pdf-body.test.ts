import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { completeOpenAiParts, type OpenAiCompletionRequest } from "../openai-responses"
import { OFFICIAL, ok, PROXY, resetFakesAfterEach } from "./fake-provider"

setFlagsFromString("--expose-gc")
const forceGc = runInNewContext("gc") as () => void
const MB = 1024 * 1024

resetFakesAfterEach()

const syntheticPdf = (size: number) => {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff
  return bytes
}
const file = (data: Uint8Array, fileName?: string) => ({ mediaType: "application/pdf", data, fileName })
const send = (extra: Partial<OpenAiCompletionRequest>) =>
  completeOpenAiParts({
    apiKey: "sk-test",
    apiUrl: PROXY,
    model: "gpt-6-luna",
    maxOutputTokens: 100,
    system: "s",
    userText: "u",
    files: [],
    ...extra
  })

const inputFile = (pdf: Buffer, filename = "materi.pdf") => ({
  type: "input_file",
  filename,
  file_data: "data:application/pdf;base64," + pdf.toString("base64")
})
const payload = (system: string, user: string, files: Array<unknown>, store = false, extra = {}) =>
  JSON.stringify({
    model: "gpt-6-luna",
    max_output_tokens: 100,
    ...(store ? { store: false } : {}),
    input: [
      { role: "system", content: [{ type: "input_text", text: system }] },
      { role: "user", content: [...files, { type: "input_text", text: user }] }
    ],
    ...extra
  })

function handle(onCall: (init: RequestInit) => unknown) {
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    await onCall(init)
    return ok("ok")
  })
}

function capture() {
  const sent: Array<{ body: BodyInit | null | undefined; bytes: Buffer; headers: unknown }> = []
  handle(async ({ body, headers }) => {
    sent.push({ body, headers, bytes: Buffer.from(await new Response(body ?? null).arrayBuffer()) })
  })
  return sent
}

const SYSTEM = "Kamu guru \"SD\" — buat soal ✓"
const USER = "Topik: pecahan\nbaris\u2028baru"
const SIZES = [0, 1, 2, 3, 4, 5, 49_151, 49_152, 49_153, 100_001]

async function expectExactBodies(apiUrl: string) {
  const sent = capture()
  const expected: Array<number> = []
  for (const size of SIZES) {
    const pdf = syntheticPdf(size)
    await send({ apiUrl, system: SYSTEM, userText: USER, files: [file(pdf)] })
    const body = Buffer.from(payload(SYSTEM, USER, [inputFile(pdf)], apiUrl === OFFICIAL), "utf8")
    expect(sent.at(-1)!.bytes.equals(body), String(size)).toBe(true)
    expected.push(body.byteLength)
  }
  return { sent, expected }
}

async function growthInFlight(apiUrl: string, live: (usage: NodeJS.MemoryUsage) => number) {
  const pdf = syntheticPdf(10 * MB)
  const measure = () => {
    forceGc()
    return live(process.memoryUsage())
  }
  let growth = Number.NaN
  let received = 0
  handle(async ({ body }) => {
    growth = measure() - before
    received = body instanceof Uint8Array ? body.byteLength : (await new Response(body).arrayBuffer()).byteLength
  })
  const before = measure()
  await send({ apiUrl, files: [file(pdf)] })
  expect(received).toBeGreaterThan(13 * MB)
  return growth / MB
}

describe("buffered PDF request body", () => {
  it("sends exactly the bytes of the JSON payload for every remainder of the PDF length", async () => {
    await expectExactBodies(PROXY)
  })

  it("keeps file order, file names, the JSON schema and the cache key", async () => {
    const [first, second] = [syntheticPdf(10), syntheticPdf(11)]
    const sent = capture()
    await send({
      apiUrl: OFFICIAL,
      promptCacheKey: "cache",
      files: [file(first, "bab-1.pdf"), file(second)],
      jsonSchema: { name: "exam_questions", schema: { type: "object" } }
    })
    const format = { type: "json_schema", name: "exam_questions", schema: { type: "object" }, strict: true }
    expect(sent[0]!.bytes.toString("utf8")).toBe(
      payload("s", "u", [inputFile(first, "bab-1.pdf"), inputFile(second)], true, {
        prompt_cache_key: "cache",
        text: { format }
      })
    )
  })

  it("rejects non-PDF file parts", async () => {
    capture()
    await expect(send({ files: [{ mediaType: "image/png", data: syntheticPdf(4) }] })).rejects.toThrow(
      "Unsupported OpenAI file media type: image/png"
    )
  })

  it("holds one body-sized buffer while a 10 MB PDF is in flight", async () => {
    const mb = await growthInFlight(PROXY, (usage) => usage.heapUsed + usage.external)
    expect(mb).toBeGreaterThan(8)
    expect(mb).toBeLessThan(20)
  })
})

describe("PDF request body on runtimes with FixedLengthStream", () => {
  let created: Array<number>
  beforeEach(() => {
    created = []
    vi.stubGlobal(
      "FixedLengthStream",
      class extends TransformStream<Uint8Array, Uint8Array> {
        constructor(expected: number) {
          let seen = 0
          super({
            transform(chunk, controller) {
              seen += chunk.byteLength
              if (seen > expected) controller.error(new Error("more bytes than the fixed length"))
              else controller.enqueue(chunk)
            },
            flush(controller) {
              if (seen !== expected) controller.error(new Error("fewer bytes than the fixed length"))
            }
          })
          created.push(expected)
        }
      }
    )
  })

  it("streams exactly the JSON payload bytes with a matching fixed length", async () => {
    const { expected, sent } = await expectExactBodies(OFFICIAL)
    expect(created).toEqual(expected)
    for (const { body, headers } of sent) {
      expect(body).toBeInstanceOf(ReadableStream)
      expect(headers).toEqual({ authorization: "Bearer sk-test", "content-type": "application/json" })
    }
  })

  it("keeps text-only requests as a string and custom endpoints buffered", async () => {
    const pdf = syntheticPdf(100_001)
    const sent = capture()
    await send({ apiUrl: OFFICIAL })
    await send({ files: [file(pdf)] })
    expect(sent[0]!.body).toBe(payload("s", "u", [], true))
    expect(sent[1]!.body).toBeInstanceOf(Uint8Array)
    expect(sent[1]!.bytes.equals(Buffer.from(payload("s", "u", [inputFile(pdf)])))).toBe(true)
    expect(created).toEqual([])
  })

  it("holds no body-sized buffer before the provider reads a 10 MB PDF body", async () => {
    const mb = await growthInFlight(OFFICIAL, (usage) => usage.heapUsed + usage.external + usage.arrayBuffers)
    expect(mb).toBeLessThan(2)
  })

  it("stops producing body bytes when the provider cancels the upload", async () => {
    let pulled = 0
    handle(async ({ body }) => {
      const reader = (body as ReadableStream<Uint8Array>).getReader()
      pulled += (await reader.read()).value?.byteLength ?? 0
      await reader.cancel(new Error("connection lost"))
      throw new TypeError("Network connection lost.")
    })
    await expect(send({ apiUrl: OFFICIAL, files: [file(syntheticPdf(10 * MB))] })).rejects.toThrow(
      "Network connection lost."
    )
    expect(pulled).toBeLessThan(MB)
  })
})
