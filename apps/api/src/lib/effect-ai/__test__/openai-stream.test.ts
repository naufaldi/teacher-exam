import { Effect, Fiber, Stream } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { buildOpenAiModelLayers } from "../layers"
import { buildPrompt } from "../prompt"
import { runStreamText } from "../run"

afterEach(() => {
  vi.unstubAllGlobals()
})

function openProviderStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
    }
  })
  vi.stubGlobal("fetch", async () => new Response(body, { headers: { "content-type": "text/event-stream" } }))
  const layers = buildOpenAiModelLayers({
    provider: "openai",
    apiKey: "sk-test",
    apiUrl: "https://proxy.example/v1",
    model: "m",
    discussionModel: "m",
    maxTokens: 100,
    discussionMaxTokens: 100,
    validationMaxTokens: 100
  })
  const received: Array<string> = []
  const fiber = Effect.runFork(
    Stream.runForEach(
      runStreamText({
        modelLayer: layers.discussion,
        prompt: buildPrompt({ system: "sys", user: "pembahasan" }),
        model: "m",
        logEvent: "discussion",
        errorContext: { provider: "openai", baseURL: "https://proxy.example/v1" }
      }),
      (chunk) => Effect.sync(() => received.push(chunk))
    )
  )
  return {
    received,
    send: (raw: string) => controller.enqueue(new TextEncoder().encode(raw)),
    close: () => controller.close(),
    result: Effect.runPromiseExit(Fiber.join(fiber))
  }
}

const delta = (text: string) => `data: ${JSON.stringify({ type: "response.output_text.delta", delta: text })}`

it("forwards each delta before the provider stream ends, across split events", async () => {
  const stream = openProviderStream()
  const first = `event: response.output_text.delta\r\n${delta("Halo")}\r\n\r\n`
  stream.send(first.slice(0, 40))
  stream.send(first.slice(40))
  await vi.waitFor(() => expect(stream.received).toEqual(["Halo"]))

  stream.send(`${delta(" guru")}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}`)
  stream.close()
  expect((await stream.result)._tag).toBe("Success")
  expect(stream.received).toEqual(["Halo", " guru"])
})

it("fails when the provider reports an error after a delta", async () => {
  const stream = openProviderStream()
  stream.send(`${delta("Halo")}\n\n`)
  await vi.waitFor(() => expect(stream.received).toEqual(["Halo"]))
  stream.send("data: {\"type\":\"error\"}\n\n")
  stream.close()
  expect((await stream.result)._tag).toBe("Failure")
})
