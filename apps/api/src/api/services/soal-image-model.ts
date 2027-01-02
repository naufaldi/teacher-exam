import * as FetchHttpClient from "@effect/platform/FetchHttpClient"
import * as HttpClient from "@effect/platform/HttpClient"
import * as HttpClientRequest from "@effect/platform/HttpClientRequest"
import { Context, Duration, Effect, Layer } from "effect"
import { type RecordModelUsage, traceModelCall, traceOperation } from "../../lib/ai-tracing"
import { DEFAULT_OPENAI_BASE_URL } from "../../lib/effect-ai/constants"
import { AI_TIMEOUT_MESSAGE } from "../../lib/effect-ai/provider-http"
import { aiTimeoutMs } from "../../lib/effect-ai/settings"
import { decodeGptImagePayload, gptImageGenerationBody, resolveGptImageModelId } from "../../lib/gpt-image"
import { ApiAiError } from "../errors/http"

export const TEST_GPT_IMAGE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

export class SoalImageModel extends Context.Tag("SoalImageModel")<SoalImageModel, {
  readonly generateImage: (prompt: string) => Effect.Effect<{ readonly dataBase64: string }, ApiAiError>
}>() {}

export function generateGptImage(prompt: string, record?: RecordModelUsage): Effect.Effect<
  { readonly dataBase64: string },
  ApiAiError,
  HttpClient.HttpClient
> {
  return Effect.gen(function*() {
    const apiKey = process.env["OPENAI_API_KEY"]
    if (apiKey === undefined || apiKey === "") {
      return yield* Effect.fail(
        new ApiAiError({ error: "OPENAI_API_KEY is required to draw a model image", code: "AI_ERROR" })
      )
    }
    const baseUrl = (process.env["OPENAI_BASE_URL"] ?? DEFAULT_OPENAI_BASE_URL).replace(/\/$/, "")
    const model = resolveGptImageModelId(process.env)
    const http = yield* HttpClient.HttpClient
    const request = yield* HttpClientRequest.bodyJson(
      HttpClientRequest.post(`${baseUrl}/images/generations`).pipe(
        HttpClientRequest.setHeader("Authorization", `Bearer ${apiKey}`)
      ),
      gptImageGenerationBody(prompt, model)
    ).pipe(Effect.mapError(() => new ApiAiError({ error: "Image model request failed", code: "AI_ERROR" })))
    const response = yield* http.execute(request).pipe(
      Effect.mapError(() => new ApiAiError({ error: "Image model request failed", code: "AI_ERROR" }))
    )
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(
        new ApiAiError({ error: `Image model returned ${response.status}`, code: "AI_ERROR" })
      )
    }
    const json = yield* response.json.pipe(
      Effect.mapError(() => new ApiAiError({ error: "Image model returned invalid JSON", code: "AI_ERROR" }))
    )
    const usage = (json as { usage?: { input_tokens?: number; output_tokens?: number } } | null)?.usage
    record?.("stop", { inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens })
    const decoded = decodeGptImagePayload(json)
    if (decoded === null) {
      return yield* Effect.fail(
        new ApiAiError({ error: "Image model returned no image", code: "AI_ERROR" })
      )
    }
    return decoded
  }).pipe(
    Effect.timeoutFail({
      duration: Duration.millis(aiTimeoutMs("image")),
      onTimeout: () => new ApiAiError({ error: AI_TIMEOUT_MESSAGE, code: "AI_ERROR" })
    })
  )
}

export const SoalImageModelLive = Layer.succeed(SoalImageModel, {
  generateImage: (prompt: string) =>
    traceOperation(
      "question.image",
      traceModelCall(
        "generateImage",
        { model: resolveGptImageModelId(process.env), errorContext: { provider: "openai" } },
        (record) => generateGptImage(prompt, record)
      )
    ).pipe(Effect.provide(FetchHttpClient.layer))
})

export const TestSoalImageModelLive = Layer.succeed(SoalImageModel, {
  generateImage: () => Effect.succeed({ dataBase64: TEST_GPT_IMAGE_PNG })
})
