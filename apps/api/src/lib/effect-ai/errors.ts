import type * as AiError from "@effect/ai/AiError"
import { Match } from "effect"
import { type AiFailureKind, AiGenerationError } from "../../errors"
import { AI_CREDIT_MESSAGE, AI_TIMEOUT_MESSAGE } from "./provider-http"

export interface ProviderErrorContext {
  provider?: "anthropic" | "minimax" | "openai"
  baseURL?: string
}

export function appendConnectionContext(message: string, context: ProviderErrorContext): string {
  if (!/connection|fetch failed|timed? ?out|enotfound|econn/i.test(message)) {
    return message
  }
  const details: Array<string> = []
  if (context.provider !== undefined) {
    details.push(`provider=${context.provider}`)
  }
  if (context.baseURL !== undefined) {
    try {
      const url = new URL(context.baseURL)
      if (url.host) {
        details.push(`host=${url.host}`)
      }
    } catch {
      // keep original message when baseURL is invalid
    }
  }
  if (details.length === 0) {
    return message
  }
  return `${message} (${details.join(", ")})`
}

function summarizeAiError(error: AiError.AiError): string {
  return Match.value(error).pipe(
    Match.tag("HttpRequestError", (err) => {
      if (/timeout|timed out|aborted/i.test(err.message)) return AI_TIMEOUT_MESSAGE
      return err.message
    }),
    Match.tag("HttpResponseError", (err) => {
      const status = err.response.status
      const body = `${err.body ?? ""} ${err.description ?? ""}`
      if (status === 400 && /credit|billing|insufficient/i.test(body)) return AI_CREDIT_MESSAGE
      return `[HTTP ${status}] ${err.message}`
    }),
    Match.tag("MalformedInput", (err) => err.message),
    Match.tag("MalformedOutput", (err) => err.message),
    Match.tag("UnknownError", (err) => err.description ?? err.message),
    Match.exhaustive
  )
}

const NON_SCHEMA_REJECTION = /credit|billing|insufficient|context[_ ]length|maximum context|too long|invalid[_ ]file/i

/** Classifies a provider HTTP failure without exposing its body. */
export function classifyHttpFailure(status: number, body: string): AiFailureKind {
  if (status === 401 || status === 403) return "auth"
  if (status === 429) return /insufficient_quota|billing/i.test(body) ? "fatal" : "transient"
  if (status === 408 || status === 409 || status >= 500) return "transient"
  if ((status === 400 || status === 422) && !NON_SCHEMA_REJECTION.test(body)) return "schema_rejected"
  return "fatal"
}

function classifyAiError(error: AiError.AiError): AiFailureKind {
  return Match.value(error).pipe(
    Match.tag(
      "HttpRequestError",
      (err): AiFailureKind => /timeout|timed out|aborted/i.test(err.message) ? "timeout" : "transient"
    ),
    Match.tag("HttpResponseError", (err): AiFailureKind =>
      err.reason === "StatusCode"
        ? classifyHttpFailure(err.response.status, `${err.body ?? ""} ${err.description ?? ""}`)
        : "decode_failed"),
    Match.tag("MalformedInput", (): AiFailureKind => "fatal"),
    Match.tag("MalformedOutput", (): AiFailureKind => "decode_failed"),
    Match.tag("UnknownError", (err): AiFailureKind => {
      const kind = (err.cause as { kind?: AiFailureKind } | undefined)?.kind
      if (kind !== undefined) return kind
      return /fetch failed|econnreset|socket hang up/i.test(err.description ?? "") ? "transient" : "fatal"
    }),
    Match.exhaustive
  )
}

/** The error every expired AI deadline fails with. */
export function aiTimeoutError(): AiGenerationError {
  return new AiGenerationError({ cause: AI_TIMEOUT_MESSAGE, kind: "timeout" })
}

/** True when the failure is an expired AI deadline. */
export function isAiTimeout(error: AiGenerationError): boolean {
  return error.kind === "timeout" || error.cause === AI_TIMEOUT_MESSAGE
}

export function mapAiError(
  error: AiError.AiError,
  context: ProviderErrorContext
): AiGenerationError {
  const message = appendConnectionContext(summarizeAiError(error), context)
  return new AiGenerationError({ cause: message, kind: classifyAiError(error) })
}
