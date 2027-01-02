import { Cause, Effect, Exit } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiDatabaseError } from "../../api/errors/http"
import { CurriculumReadError } from "../../api/services/curriculum-service"
import { SoalImageModel, SoalImageModelLive } from "../../api/services/soal-image-model"
import { AiGenerationError } from "../../errors"
import { logAiEvent } from "../ai-log"
import { configuredGenerationModel, estimateCostUsd, fingerprintPrompts, promptVersion } from "../ai-provenance"
import {
  captureLogs,
  fail,
  failure,
  resetFakesAfterEach,
  run,
  serve,
  stubEnv
} from "../effect-ai/__test__/fake-provider"
import { resolveMinimaxLayerConfig } from "../effect-ai/layers"
import { AI_TIMEOUT_MESSAGE } from "../effect-ai/provider-http"
import { classifyGenerationExit, classifyGenerationResult } from "../generation-outcomes"
import { decodeGptImagePayload, resolveGptImageModelId } from "../gpt-image"
import { createMinimaxFetch, isMinimaxDnsFallbackEnabled, resolveHostViaGoogleDns } from "../minimax-fetch"
import { assertAiProviderReady, readAiProvider } from "../production-ai-config"

resetFakesAfterEach()

describe("provider config and provenance", () => {
  it("defaults to OpenAI and never falls back to Anthropic", () => {
    expect(readAiProvider({})).toBe("openai")
    expect(assertAiProviderReady({ OPENAI_API_KEY: "k" })).toEqual({
      provider: "openai",
      model: "gpt-6-luna",
      discussionModel: "gpt-6-luna",
      baseUrl: "https://api.openai.com/v1"
    })
    expect(assertAiProviderReady({ OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://x.test/v1" }).baseUrl).toBe(
      "https://x.test/v1"
    )
    expect(() => assertAiProviderReady({ ANTHROPIC_API_KEY: "k" })).toThrow(
      "OPENAI_API_KEY is required when AI_PROVIDER=openai. Refusing to fall back to Anthropic."
    )
  })

  it("reports the generation model, including PDFs MiniMax hands to Anthropic", () => {
    expect(configuredGenerationModel({ AI_PROVIDER: "openai", AI_MODEL: "m1" })).toBe("m1")
    expect(configuredGenerationModel({})).toBe("gpt-6-luna")
    expect(configuredGenerationModel({ AI_PROVIDER: "minimax" })).toBe("MiniMax-M2.7")
    expect(configuredGenerationModel({ AI_PROVIDER: "minimax", AI_MODEL: "mm" }, true)).toBe("mm")
    expect(configuredGenerationModel({ AI_PROVIDER: "minimax" }, true)).toBe("claude-opus-4-5")
  })

  it("fingerprints prompts and prices model usage", () => {
    expect(promptVersion()).toMatch(/^[0-9a-f]{12}$/)
    expect(fingerprintPrompts([{ system: "a", user: "b" }])).not.toBe(fingerprintPrompts([{ system: "a", user: "c" }]))
    const usage = { inputTokens: 200_000, cachedInputTokens: 100_000, outputTokens: 100_000 }
    expect(estimateCostUsd("gpt-6-luna", usage)).toBeCloseTo(0.061, 8)
    expect(estimateCostUsd("gpt-6-luna", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(0.95, 8)
    expect(estimateCostUsd("unknown", { inputTokens: 10 })).toBeUndefined()
  })
})

describe("AI logs", () => {
  it.each([
    [{}, 0],
    [{ AI_LOG: "1" }, 1],
    [{ DEV_AUTH_ENABLED: "true" }, 1],
    [{ NODE_ENV: "development" }, 1]
  ])("logs warnings always and info for %o", (env, infoCount) => {
    stubEnv({ AI_LOG: "", DEV_AUTH_ENABLED: "", NODE_ENV: "test", OTEL_EXPORTER_OTLP_ENDPOINT: "http://x", ...env })
    const info = captureLogs("info")
    const warn = captureLogs("warn")
    logAiEvent("test.scope", "info", { model: "m" })
    logAiEvent("test.scope", "warn", { message: `bad sk-ant-${"a".repeat(24)}` })
    expect(info.events()).toHaveLength(infoCount)
    expect(warn.events()).toEqual([{ scope: "test.scope", message: "bad sk-ant-[REDACTED]" }])
  })
})

describe("generation outcomes", () => {
  it.each(
    [
      [{ _tag: "validation_error", details: "x" }, "validation"],
      [{ _tag: "conflict_error", details: "x" }, "conflict"],
      [{ _tag: "insufficient_materi", details: "x" }, "insufficient_materi"],
      [{ _tag: "ai_error", message: "x" }, "ai"],
      [{ _tag: "database_error", message: "x" }, "database"]
    ] as const
  )("marks %o as failed at the %s stage", (result, failureStage) => {
    expect(classifyGenerationResult(result)).toEqual({ status: "failed", failureStage, questionsCount: null })
  })

  it.each([
    [Exit.fail(new AiGenerationError({ cause: "boom" })), "ai"],
    [Exit.fail(new CurriculumReadError({ cause: "missing" })), "curriculum"],
    [Exit.fail(new ApiDatabaseError({ error: "locked", code: "DATABASE_ERROR" })), "database"],
    [Exit.failCause(Cause.die(new Error("bug"))), "unknown"]
  ])("marks thrown failure %# at its stage", (exit, failureStage) => {
    expect(classifyGenerationExit(exit)).toMatchObject({ status: "failed", failureStage })
  })

  it("counts only real questions when a success has placeholders", () => {
    const body = { questions: [{}, {}, {}, {}, {}], generationIncomplete: true, failedQuestionNumbers: [2, 5] }
    expect(classifyGenerationResult({ _tag: "success", status: 201, body })).toEqual({
      status: "partial",
      failureStage: null,
      questionsCount: 3
    })
  })
})

describe("image model", () => {
  const draw = Effect.flatMap(SoalImageModel, (model) => model.generateImage("pohon")).pipe(
    Effect.provide(SoalImageModelLive)
  )

  it("asks for one compressed low-quality jpeg", async () => {
    stubEnv({ OPENAI_API_KEY: "k", OPENAI_IMAGE_MODEL: "" })
    const sent = serve(Response.json({ data: [{ b64_json: "iVBORw0KGgo=" }] }), fail(500))
    expect(await run(draw)).toEqual({ dataBase64: "iVBORw0KGgo=" })
    expect(sent[0]!.body).toEqual({
      model: "gpt-image-2.5-sunburst",
      prompt: "pohon",
      n: 1,
      size: "1024x1024",
      quality: "low",
      output_format: "jpeg",
      output_compression: 80
    })
    expect((await failure(draw)).error).toBe("Image model returned 500")
    expect(resolveGptImageModelId({ OPENAI_IMAGE_MODEL: "gpt-image-2.5-flare" })).toBe("gpt-image-2.5-flare")
    expect(decodeGptImagePayload({ data: [] })).toBeNull()
    expect(decodeGptImagePayload({ data: [{ url: "https://example.test/x.png" }] })).toBeNull()
  })

  it("aborts a stalled request and reports the timeout message", async () => {
    stubEnv({ OPENAI_API_KEY: "k", AI_TIMEOUT_IMAGE_MS: "20" })
    const sent = serve("hang")
    expect((await failure(draw)).error).toBe(AI_TIMEOUT_MESSAGE)
    expect(sent[0]!.signal?.aborted).toBe(true)
  })
})

describe("MiniMax DNS fallback", () => {
  const dnsError = Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })
  })
  const answers = (...Answer: Array<unknown>) => serve(() => Response.json({ Answer }))

  it("reads A records and fails when there are none", async () => {
    answers({ type: 5, data: "lb.minimax.io." }, { type: 1, data: "1.1.1.1" }, { type: 1, data: "2.2.2.2" })
    expect(await resolveHostViaGoogleDns("api.minimax.io")).toEqual(["1.1.1.1", "2.2.2.2"])
    answers()
    await expect(resolveHostViaGoogleDns("api.minimax.io")).rejects.toThrow(/no A records/)
  })

  it("retries only MiniMax hosts through the resolved IP", async () => {
    answers({ type: 1, data: "1.1.1.1" })
    const ipFetch = vi.fn(async () => new Response("ok-from-ip"))
    const minimaxFetch = createMinimaxFetch(vi.fn().mockRejectedValue(dnsError), ipFetch)
    const response = await minimaxFetch("https://api.minimax.io/anthropic/v1/messages", { method: "POST", body: "{}" })
    expect(await response.text()).toBe("ok-from-ip")
    expect(ipFetch).toHaveBeenCalledWith(expect.any(URL), "1.1.1.1", expect.anything())
    await expect(minimaxFetch("https://api.anthropic.com/v1/messages")).rejects.toBe(dnsError)
  })

  it("is on by default for the default MiniMax endpoint and can be turned off", () => {
    expect(resolveMinimaxLayerConfig({ MINIMAX_API_KEY: "k", MINIMAX_ANTHROPIC_BASE_URL: "" }).apiUrl).toBe(
      "https://api.minimax.io/anthropic"
    )
    vi.stubEnv("MINIMAX_DNS_FALLBACK", "1")
    expect(isMinimaxDnsFallbackEnabled()).toBe(true)
    vi.stubEnv("MINIMAX_DNS_FALLBACK", "0")
    expect(isMinimaxDnsFallbackEnabled()).toBe(false)
  })
})
