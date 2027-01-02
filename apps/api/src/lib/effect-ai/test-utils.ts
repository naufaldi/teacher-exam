import * as LanguageModel from "@effect/ai/LanguageModel"
import * as Prompt from "@effect/ai/Prompt"
import * as Response from "@effect/ai/Response"
import { Effect, Layer, Schema, Stream } from "effect"
import { AiGenerationError } from "../../errors"
import type { ModelLayers } from "./layers"

const decodeFailed = (cause: string) => new AiGenerationError({ cause, kind: "decode_failed" })

const content = (text: string): Array<Response.Part<Record<string, never>>> => [
  Response.makePart("text", { text }),
  Response.makePart("finish", {
    reason: "stop",
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, reasoningTokens: undefined, cachedInputTokens: undefined }
  })
]

/** Fake model layers that answer every call with `text` and record the prompts they receive. */
export function createFakeModelLayersFromText(
  text: string,
  { streamChunks = [text] }: { streamChunks?: ReadonlyArray<string> } = {}
): { layers: ModelLayers; calls: Array<{ prompt: Prompt.Prompt }> } {
  const calls: Array<{ prompt: Prompt.Prompt }> = []
  const record = (prompt: Prompt.RawInput) => calls.push({ prompt: Prompt.make(prompt) })
  const service: LanguageModel.Service = {
    generateText: (options) =>
      Effect.sync(() => {
        record(options.prompt)
        return new LanguageModel.GenerateTextResponse(content(text))
      }) as ReturnType<LanguageModel.Service["generateText"]>,
    generateObject: (options) =>
      Effect.gen(function*() {
        record(options.prompt)
        const parsed = yield* Effect.try({
          try: () => JSON.parse(text) as unknown,
          catch: (cause) => decodeFailed(`AI returned non-JSON output: ${(cause as Error).message}`)
        })
        const key = options.objectName === "curriculum_validation" ? "items" : "questions"
        const value = yield* Schema.decodeUnknown(options.schema)(Array.isArray(parsed) ? { [key]: parsed } : parsed)
          .pipe(
            Effect.mapError((error) => decodeFailed(`Structured output failed schema validation: ${String(error)}`))
          )
        return new LanguageModel.GenerateObjectResponse(value, content(JSON.stringify(value)))
      }) as ReturnType<LanguageModel.Service["generateObject"]>,
    streamText: (options) => {
      record(options.prompt)
      return Stream.fromIterable(
        streamChunks.map((delta, index) => Response.textDeltaPart({ id: `chunk-${index}`, delta }))
      )
    }
  }
  const layer = Layer.succeed(LanguageModel.LanguageModel, service)
  return { layers: { text: layer, pdf: layer, discussion: layer, validation: layer }, calls }
}
