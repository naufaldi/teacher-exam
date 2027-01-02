/**
 * Direct OpenAI Responses API client over global fetch, so it runs the same on Node and
 * Cloudflare Workers (no runtime module resolution).
 */
import type { AiFailureKind } from "../../errors"
import { classifyHttpFailure } from "./errors"

export interface OpenAiFilePart {
  readonly mediaType: string
  readonly fileName?: string
  readonly data: Uint8Array | string | URL
}

export interface OpenAiJsonSchemaRequest {
  readonly name: string
  readonly schema: Record<string, unknown>
}

export interface OpenAiCompletionRequest {
  readonly apiKey: string
  readonly apiUrl?: string
  readonly model: string
  readonly maxOutputTokens: number
  readonly system: string
  readonly userText: string
  readonly files: ReadonlyArray<OpenAiFilePart>
  readonly jsonSchema?: OpenAiJsonSchemaRequest
  readonly promptCacheKey?: string
  readonly reasoningEffort?: string
  readonly signal?: AbortSignal
}

export interface OpenAiFinishPart {
  readonly type: "finish"
  readonly reason: "stop" | "length" | "unknown"
  readonly usage: {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly cachedInputTokens?: number
    readonly reasoningTokens?: number
  }
}

export interface OpenAiTextPart {
  readonly type: "text"
  readonly text: string
}

export type OpenAiResponsePart = OpenAiTextPart | OpenAiFinishPart

export interface OpenAiStreamPart {
  readonly type: "text-start" | "text-delta" | "text-end"
  readonly id: string
  readonly delta?: string
}

export function isOpenAiPlatform(apiUrl: string | undefined): boolean {
  if (apiUrl === undefined) {
    return true
  }
  try {
    return new URL(apiUrl).hostname === "api.openai.com"
  } catch {
    return false
  }
}

function systemRole(model: string): "developer" | "system" {
  if (
    model.startsWith("o") ||
    model.startsWith("gpt-5") ||
    model.startsWith("codex-") ||
    model.startsWith("computer-use")
  ) {
    return "developer"
  }
  return "system"
}

function fileBytes(data: OpenAiFilePart["data"]): Uint8Array {
  if (data instanceof Uint8Array) {
    return data
  }
  if (typeof data === "string") {
    return Buffer.from(data)
  }
  throw new Error("OpenAI file parts must be inline bytes")
}

const pdfDataUrlPrefix = "data:application/pdf;base64,"
const base64ChunkBytes = 3 * 16 * 1024

interface PendingPdf {
  readonly marker: string
  readonly bytes: Uint8Array
}

function fileContent(file: OpenAiFilePart, marker: string): Record<string, string> {
  if (file.mediaType !== "application/pdf") {
    throw new Error(`Unsupported OpenAI file media type: ${file.mediaType}`)
  }
  return {
    type: "input_file",
    filename: file.fileName ?? "materi.pdf",
    file_data: marker
  }
}

function base64Length(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4
}

function writeBase64(out: Buffer, offset: number, bytes: Uint8Array): number {
  let written = offset
  for (let start = 0; start < bytes.byteLength; start += base64ChunkBytes) {
    const length = Math.min(base64ChunkBytes, bytes.byteLength - start)
    const chunk = Buffer.from(bytes.buffer, bytes.byteOffset + start, length).toString("base64")
    written += out.write(chunk, written, "latin1")
  }
  return written
}

type RequestBody = string | Uint8Array | ReadableStream<Uint8Array>

type FixedLengthStreamConstructor = new(expectedLength: number) => TransformStream<Uint8Array, Uint8Array>

function fixedLengthStream(): FixedLengthStreamConstructor | undefined {
  return (globalThis as { FixedLengthStream?: FixedLengthStreamConstructor }).FixedLengthStream
}

function streamParts(
  parts: ReadonlyArray<string | Uint8Array>,
  total: number,
  FixedLength: FixedLengthStreamConstructor
): ReadableStream<Uint8Array> {
  let index = 0
  let start = 0
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      for (;;) {
        const part = parts[index]
        if (part === undefined) {
          controller.close()
          return
        }
        if (typeof part === "string") {
          index++
          if (part.length > 0) {
            controller.enqueue(Buffer.from(part, "utf8"))
            return
          }
          continue
        }
        const offset = start
        const length = Math.min(base64ChunkBytes, part.byteLength - offset)
        start += length
        if (start >= part.byteLength) {
          index++
          start = 0
        }
        if (length > 0) {
          const chunk = Buffer.from(part.buffer, part.byteOffset + offset, length).toString("base64")
          controller.enqueue(Buffer.from(chunk, "latin1"))
          return
        }
      }
    },
    cancel() {
      index = parts.length
    }
  }, { highWaterMark: 0 })
  return source.pipeThrough(new FixedLength(total))
}

function encodeRequestBody(
  payload: Record<string, unknown>,
  pdfs: ReadonlyArray<PendingPdf>,
  allowStream: boolean
): RequestBody {
  const json = JSON.stringify(payload)
  if (pdfs.length === 0) {
    return json
  }
  const parts: Array<string | Uint8Array> = []
  let cursor = 0
  for (const pdf of pdfs) {
    const quoted = JSON.stringify(pdf.marker)
    const at = json.indexOf(quoted)
    if (at < cursor || json.lastIndexOf(quoted) !== at) {
      throw new Error("OpenAI PDF placeholder must appear exactly once")
    }
    parts.push(`${json.slice(cursor, at)}"${pdfDataUrlPrefix}`, pdf.bytes)
    cursor = at + quoted.length - 1
  }
  parts.push(json.slice(cursor))

  let total = 0
  for (const part of parts) {
    total += typeof part === "string" ? Buffer.byteLength(part, "utf8") : base64Length(part.byteLength)
  }
  const FixedLength = allowStream ? fixedLengthStream() : undefined
  if (FixedLength !== undefined) {
    return streamParts(parts, total, FixedLength)
  }
  const out = Buffer.allocUnsafe(total)
  let offset = 0
  for (const part of parts) {
    offset = typeof part === "string" ? offset + out.write(part, offset, "utf8") : writeBase64(out, offset, part)
  }
  if (offset !== total) {
    throw new Error("OpenAI request body length mismatch")
  }
  return out
}

function requestBody(
  request: OpenAiCompletionRequest,
  extra: Record<string, unknown>,
  allowStream: boolean
): RequestBody {
  const batch = crypto.randomUUID()
  const pdfs: Array<PendingPdf> = []
  const fileParts = request.files.map((file, index) => {
    const marker = `teacher-exam-pdf:${batch}:${index}`
    const content = fileContent(file, marker)
    pdfs.push({ marker, bytes: fileBytes(file.data) })
    return content
  })
  return encodeRequestBody({ ...requestPayload(request, fileParts), ...extra }, pdfs, allowStream)
}

function requestPayload(
  request: OpenAiCompletionRequest,
  fileParts: ReadonlyArray<Record<string, string>>
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: request.model,
    max_output_tokens: request.maxOutputTokens,
    ...(isOpenAiPlatform(request.apiUrl) ? { store: false } : {}),
    input: [
      {
        role: systemRole(request.model),
        content: [{ type: "input_text", text: request.system }]
      },
      {
        role: "user",
        content: [
          ...fileParts,
          { type: "input_text", text: request.userText }
        ]
      }
    ]
  }
  if (request.promptCacheKey !== undefined) {
    payload["prompt_cache_key"] = request.promptCacheKey
  }
  if (request.reasoningEffort !== undefined) {
    payload["reasoning"] = { effort: request.reasoningEffort }
  }
  if (request.jsonSchema !== undefined) {
    payload["text"] = {
      format: {
        type: "json_schema",
        name: request.jsonSchema.name,
        schema: request.jsonSchema.schema,
        strict: true
      }
    }
  }
  return payload
}

function finishReason(status: string | undefined, text: string): OpenAiFinishPart["reason"] {
  if (status === "incomplete") {
    return "length"
  }
  if (status === "completed" || text.length > 0) {
    return "stop"
  }
  return "unknown"
}

function readOutputText(body: {
  readonly output?: ReadonlyArray<{
    readonly type?: string
    readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>
  }>
}): string {
  const chunks: Array<string> = []
  for (const item of body.output ?? []) {
    if (item.type !== "message" || item.content === undefined) {
      continue
    }
    for (const part of item.content) {
      if ((part.type === "output_text" || part.type === "text") && part.text !== undefined) {
        chunks.push(part.text)
      }
    }
  }
  return chunks.join("")
}

interface OpenAiUsageBody {
  readonly input_tokens?: number
  readonly input_tokens_details?: { readonly cached_tokens?: number }
  readonly output_tokens?: number
  readonly output_tokens_details?: { readonly reasoning_tokens?: number }
  readonly total_tokens?: number
}

function readUsage(body: { readonly usage?: OpenAiUsageBody }): OpenAiFinishPart["usage"] {
  const cached = body.usage?.input_tokens_details?.cached_tokens
  const reasoning = body.usage?.output_tokens_details?.reasoning_tokens
  return {
    inputTokens: body.usage?.input_tokens ?? 0,
    outputTokens: body.usage?.output_tokens ?? 0,
    totalTokens: body.usage?.total_tokens ?? 0,
    ...(cached !== undefined ? { cachedInputTokens: cached } : {}),
    ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {})
  }
}

const defaultApiUrl = "https://api.openai.com/v1"

class OpenAiHttpError extends Error {
  readonly kind: AiFailureKind
  constructor(status: number, kind: AiFailureKind) {
    super(`OpenAI Responses API returned HTTP ${status}`)
    this.kind = kind
  }
}

async function postResponses(request: OpenAiCompletionRequest, extra: Record<string, unknown> = {}): Promise<Response> {
  const base = (request.apiUrl ?? defaultApiUrl).replace(/\/+$/, "")
  const response = await globalThis.fetch(`${base}/responses`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${request.apiKey}`,
      "content-type": "application/json"
    },
    body: requestBody(request, extra, base === defaultApiUrl),
    ...(request.signal !== undefined ? { signal: request.signal } : {})
  })
  if (!response.ok) {
    const body = await response.text().catch(() => "")
    throw new OpenAiHttpError(response.status, classifyHttpFailure(response.status, body.slice(0, 4000)))
  }
  return response
}

export async function completeOpenAiParts(
  request: OpenAiCompletionRequest
): Promise<ReadonlyArray<OpenAiResponsePart>> {
  const response = await postResponses(request)
  const decoded = await response.json() as {
    readonly status?: string
    readonly output?: ReadonlyArray<{
      readonly type?: string
      readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>
    }>
    readonly usage?: OpenAiUsageBody
  }
  const text = readOutputText(decoded)
  return [
    { type: "text", text },
    {
      type: "finish",
      reason: finishReason(decoded.status, text),
      usage: readUsage(decoded)
    }
  ]
}

interface OpenAiStreamEvent {
  readonly type?: string
  readonly delta?: string
  readonly response?: {
    readonly status?: string
    readonly usage?: OpenAiUsageBody
  }
}

function parseSseEvents(body: string): ReadonlyArray<OpenAiStreamEvent> {
  const events: Array<OpenAiStreamEvent> = []
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
    if (data.length === 0 || data === "[DONE]") continue
    events.push(JSON.parse(data) as OpenAiStreamEvent)
  }
  return events
}

/** Yields provider SSE events as they arrive. */
async function* readSseEvents(body: ReadableStream<Uint8Array> | null): AsyncGenerator<OpenAiStreamEvent> {
  if (body === null) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += done ? `${decoder.decode()}\n\n` : decoder.decode(value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ""
      yield* parseSseEvents(blocks.join("\n\n"))
      if (done) return
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export async function* streamOpenAiParts(
  request: OpenAiCompletionRequest
): AsyncGenerator<OpenAiStreamPart | OpenAiFinishPart> {
  const response = await postResponses(request, { stream: true })
  const id = "openai-text"
  let usage: OpenAiFinishPart["usage"] = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  let reason: OpenAiFinishPart["reason"] = "stop"
  let completed = false
  yield { type: "text-start", id }
  for await (const event of readSseEvents(response.body)) {
    if (event.type === "error" || event.type === "response.failed") {
      throw new Error(`OpenAI Responses stream reported ${event.type}`)
    }
    if (event.type === "response.output_text.delta" && event.delta !== undefined) {
      yield { type: "text-delta", id, delta: event.delta }
    }
    if (event.type === "response.completed" || event.type === "response.incomplete") {
      completed = true
      if (event.response !== undefined) {
        usage = readUsage(event.response)
        reason = event.type === "response.incomplete" ? "length" : "stop"
      }
    }
  }
  if (!completed) {
    throw new Error("OpenAI Responses stream ended before the response completed")
  }
  yield { type: "text-end", id }
  yield { type: "finish", reason, usage }
}
