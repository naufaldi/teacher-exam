import { LanguageModel } from "@effect/ai"
import { Effect, Fiber, Schema, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { runDiscussionSse } from "../../../api/lib/sse-discussion"
import { type AiService, createDefaultAiService } from "../../../services/AiService"
import { completeOpenAiParts } from "../openai-responses"
import { buildPrompt } from "../prompt"
import { AI_CREDIT_MESSAGE, AI_TIMEOUT_MESSAGE, AI_WRONG_MODEL_MESSAGE, probeOpenAiGenerate } from "../provider-http"
import { runGenerateObject } from "../run"
import { fromWireQuestions } from "../schemas/generated-questions-wire"
import {
  captureLogs,
  collect,
  completed,
  delta,
  fail,
  input,
  OFFICIAL,
  ok,
  openAiLayers,
  openAiService,
  PROXY,
  resetFakesAfterEach,
  run,
  serve,
  sse,
  sseEvent,
  stubEnv
} from "./fake-provider"

resetFakesAfterEach()

const pdfBytes = Buffer.from("%PDF-1.7 materi guru")
const TitleSchema = Schema.Struct({ title: Schema.String })
const generateText = (apiUrl: string, extra: { system?: string; pdfBytes?: Buffer } = {}) =>
  run(
    LanguageModel.generateText({ prompt: buildPrompt({ ...input, ...extra }) }).pipe(
      Effect.provide(openAiLayers({ OPENAI_BASE_URL: apiUrl, AI_MAX_TOKENS_GENERATE: "100" }).text)
    )
  )
const text = (value: string) => ({ type: "input_text", text: value })

describe("OpenAI Responses adapter", () => {
  it("posts system, PDF and user content and returns text with cached tokens", async () => {
    const usage = { input_tokens: 3000, input_tokens_details: { cached_tokens: 2048 }, output_tokens: 20 }
    const sent = serve(() => ok("hello guru", { usage }))
    const response = await generateText(PROXY, { pdfBytes })
    await generateText(PROXY, { pdfBytes })
    expect(response.text).toBe("hello guru")
    expect(response.usage).toMatchObject({ inputTokens: 3000, cachedInputTokens: 2048 })
    expect(sent[0]!.url).toBe(`${PROXY}/responses`)
    expect(sent[0]!.body).toEqual({
      model: "gpt-6-luna",
      max_output_tokens: 100,
      input: [
        { role: "system", content: [text("sys")] },
        {
          role: "user",
          content: [
            {
              type: "input_file",
              filename: "materi.pdf",
              file_data: `data:application/pdf;base64,${pdfBytes.toString("base64")}`
            },
            text("buat soal")
          ]
        }
      ]
    })
    expect(sent[1]!.raw).toBe(sent[0]!.raw)
  })

  it("routes repeated instructions to one prompt cache on the official endpoint", async () => {
    const sent = serve(() => ok("ok"))
    for (const system of ["kelas 5", "kelas 5", "kelas 6"]) await generateText(OFFICIAL, { system })
    const keys = sent.map((r) => r.body.prompt_cache_key)
    expect(keys[0]).toBeTypeOf("string")
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })

  it("requests structured output and logs token usage without content", async () => {
    vi.stubEnv("AI_LOG", "1")
    const logs = captureLogs("info")
    const usage = { input_tokens: 900, output_tokens: 10, total_tokens: 910 }
    const cached = { ...usage, input_tokens_details: { cached_tokens: 512 } }
    const sent = serve(ok({ title: "KeluaranRahasia" }, { usage: cached }), ok({ title: "x" }, { usage }))
    const generate = () =>
      run(runGenerateObject({
        modelLayer: openAiLayers().text,
        prompt: buildPrompt({ system: "PromptRahasia", user: "PromptRahasia" }),
        model: "gpt-6-luna",
        logEvent: "ai.languageModel.generateObject",
        errorContext: { provider: "openai" },
        schema: TitleSchema,
        objectName: "title"
      }))
    expect(await generate()).toEqual({ title: "KeluaranRahasia" })
    await generate()

    expect(sent[0]!.body.text.format).toMatchObject({ type: "json_schema", name: "title", strict: true })
    expect(sent[0]!.body.text.format.schema).not.toHaveProperty("$schema")
    expect(sent[1]!.body.text).toEqual(sent[0]!.body.text)
    const counted = { inputTokens: 900, outputTokens: 10, totalTokens: 910 }
    expect(logs.events()).toMatchObject([
      { scope: "ai.languageModel.generateObject", model: "gpt-6-luna", finishReason: "stop" },
      {}
    ])
    expect(logs.events().map((e) => e.usage)).toEqual([{ ...counted, cachedInputTokens: 512 }, counted])
    expect(logs.lines().join("")).not.toContain("Rahasia")
  })

  it("forwards each delta before the provider stream ends, across split events", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const sent = serve(new Response(new ReadableStream({ start: (c) => void (controller = c) })))
    const send = (raw: string) => controller.enqueue(new TextEncoder().encode(raw))
    const received: Array<string> = []
    const fiber = Effect.runFork(
      Stream.runForEach(openAiService().streamDiscussion(input), (chunk) => Effect.sync(() => received.push(chunk)))
    )
    const first = `event: response.output_text.delta\r\n${delta("Halo").replaceAll("\n", "\r\n")}`
    send(first.slice(0, 40))
    send(first.slice(40))
    await vi.waitFor(() => expect(received).toEqual(["Halo"]))
    send(delta(" guru") + completed().trim())
    controller.close()
    await run(Fiber.join(fiber))
    expect(received).toEqual(["Halo", " guru"])
    expect(sent[0]!.body).toMatchObject({ stream: true, max_output_tokens: 16000 })
  })

  it.each([
    ["an error event", sseEvent({ type: "error", message: "overloaded" })],
    ["a failed response", sseEvent({ type: "response.failed", response: { status: "failed" } })],
    ["an early end", ""]
  ])("does not store a discussion after %s", async (_label, end) => {
    serve(sse(delta("partial "), end))
    const stored: Array<string> = []
    const response = runDiscussionSse(
      openAiService().streamDiscussion(input),
      (discussion) => Effect.sync(() => stored.push(discussion))
    )
    const body = await response.text()
    expect(stored).toEqual([])
    expect(body).toContain("event: error")
    expect(body).not.toContain("event: done")
  })
})

describe("OpenAI response storage", () => {
  const flows: Array<[string, number, (ai: AiService) => Promise<unknown>]> = [
    ["generation", 2, (ai) => Effect.runPromiseExit(ai.generate({ ...input, expectedCount: 1 }))],
    ["PDF generation", 2, (ai) => Effect.runPromiseExit(ai.generate({ ...input, pdfBytes, expectedCount: 1 }))],
    ["raw generation", 2, (ai) => run(ai.generateRaw(input))],
    ["validation", 2, (ai) => Effect.runPromiseExit(ai.validateCurriculum({ ...input, expectedCount: 1 }))],
    ["plain text", 1, (ai) => run(ai.generatePlainText!(input))],
    ["streamed discussion", 1, (ai) => run(collect(ai.streamDiscussion(input)))],
    ["health probe", 1, () => probeOpenAiGenerate(process.env, globalThis.fetch)]
  ]

  it.each(flows)("turns storage off only on the official endpoint for %s", async (_name, count, flow) => {
    captureLogs("warn")
    stubEnv({ AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test", AI_MODEL: "gpt-6-luna" })
    for (const [base, store] of [[OFFICIAL, false], [PROXY, undefined]] as const) {
      vi.stubEnv("OPENAI_BASE_URL", base)
      const sent = serve(({ body }) => body.stream ? sse(delta("hi"), completed()) : ok("bukan json"))
      await flow(createDefaultAiService())
      expect(sent.map((r) => [r.url, "store" in r.body, r.body.store])).toEqual(
        Array.from({ length: count }, () => [`${base}/responses`, store === false, store])
      )
    }
  })

  it.each([
    [undefined, true],
    [`${OFFICIAL}/`, true],
    ["https://api.openai.com.proxy.example/v1", false],
    ["https://proxy.example/api.openai.com/v1", false],
    ["proxy", false]
  ])("decides by exact host for %s", async (apiUrl, official) => {
    const sent = serve(ok("ok"))
    await completeOpenAiParts({
      apiKey: "k",
      apiUrl,
      model: "m",
      maxOutputTokens: 10,
      system: "s",
      userText: "u",
      files: []
    })
    expect("store" in sent[0]!.body).toBe(official)
  })
})

describe("strict wire schema", () => {
  type Node = Record<string, any>
  const violations = (node: Node, path = "$"): Array<string> => {
    if (node.$ref !== undefined) return []
    if (Array.isArray(node.anyOf)) return node.anyOf.flatMap((b: Node, i: number) => violations(b, `${path}|${i}`))
    if (typeof node.type !== "string") return [`${path}: untyped`]
    if (node.type === "array") return violations(node.items, `${path}[]`)
    if (node.type !== "object") return []
    const keys = Object.keys(node.properties)
    return [
      ...(JSON.stringify([...node.required].sort()) === JSON.stringify([...keys].sort()) ? [] : [`${path}: required`]),
      ...(node.additionalProperties === false ? [] : [`${path}: additionalProperties`]),
      ...keys.flatMap((key) => violations(node.properties[key], `${path}.${key}`))
    ]
  }

  it.each([true, false])("requires and types every property (figures: %s)", async (figures) => {
    const sent = serve(ok({ questions: [] }))
    await run(openAiService().generateRaw({ ...input, figures }))
    const schema = sent[0]!.body.text.format.schema
    expect(schema.type).toBe("object")
    expect(violations(schema)).toEqual([])
    if (figures) expect(violations(schema.$defs.figure)).toEqual([])
    expect(JSON.stringify(schema).includes("coordinate_plane")).toBe(figures)
  })

  it("maps nested null wire fields back to omitted domain fields", () => {
    const figure = { type: "circle", radius: 7, label: null, measure: { kind: "area", pi: null } }
    expect(fromWireQuestions([{ cognitive_level: null, figure }, { cognitive_level: "C2", figure: null }])).toEqual([
      { figure: { type: "circle", radius: 7, measure: { kind: "area" } } },
      { cognitive_level: "C2" }
    ])
  })
})

describe("health probe", () => {
  const env = { AI_PROVIDER: "openai", OPENAI_API_KEY: "k", OPENAI_BASE_URL: PROXY }
  const probe = (reply: Response | Error) => {
    const sent = serve(reply)
    return { sent, result: probeOpenAiGenerate(env, globalThis.fetch) }
  }

  it("accepts the configured model", async () => {
    const { result, sent } = probe(Response.json({ model: "gpt-6-luna" }))
    expect(await result).toEqual({ ok: true, model: "gpt-6-luna" })
    expect(sent[0]).toMatchObject({ url: `${PROXY}/responses`, body: { model: "gpt-6-luna" } })
  })

  it.each([
    [fail(400, "Your credit balance is too low"), AI_CREDIT_MESSAGE],
    [new DOMException("The operation was aborted", "AbortError"), AI_TIMEOUT_MESSAGE],
    [Response.json({ model: "gpt-5.4-mini" }), AI_WRONG_MODEL_MESSAGE],
    [fail(500), "Penyedia AI menolak generate (HTTP 500)."]
  ])("explains failure %#", async (reply, message) => {
    expect(await probe(reply).result).toEqual({ ok: false, message })
  })
})
