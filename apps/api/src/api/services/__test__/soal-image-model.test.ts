import { Effect, Either } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { AI_TIMEOUT_MESSAGE } from "../../../lib/effect-ai/provider-http"
import { SoalImageModel, SoalImageModelLive } from "../soal-image-model"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("aborts a stalled image request and reports the timeout message", async () => {
  vi.stubEnv("OPENAI_API_KEY", "k")
  vi.stubEnv("AI_TIMEOUT_IMAGE_MS", "20")
  let signal: AbortSignal | null | undefined
  vi.stubGlobal("fetch", (_url: unknown, init: RequestInit) => {
    signal = init.signal
    return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
  })
  const result = await Effect.runPromise(
    Effect.flatMap(SoalImageModel, (model) => model.generateImage("pohon")).pipe(
      Effect.either,
      Effect.provide(SoalImageModelLive)
    )
  )
  expect(Either.isLeft(result) && result.left.error).toBe(AI_TIMEOUT_MESSAGE)
  expect(signal?.aborted).toBe(true)
})
