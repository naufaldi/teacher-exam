import type { ExamDetailResponse, UpdateDiscussionInput } from "@teacher-exam/shared"
import { ExamWithQuestionsSchema } from "@teacher-exam/shared"
import { Either, Schema } from "effect"
import { ApiClientError, type ApiClientFailure, NetworkClientError } from "../api-errors.js"
import { API_BASE, fetchDecoded } from "./core.js"

export interface DiscussionStreamOptions {
  onChunk?: (text: string) => void
  replace?: boolean
}

const ChunkSchema = Schema.parseJson(Schema.Struct({ text: Schema.String }))
const DoneSchema = Schema.parseJson(ExamWithQuestionsSchema)
const ErrorSchema = Schema.parseJson(Schema.Struct({ message: Schema.String }))

function parseEvent(block: string): { event: string; data: string } {
  const lines = block.split("\n")
  const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? ""
  return { event: field("event"), data: field("data") }
}

/** Streams a generated pembahasan; always ends by calling either `onDone` or `onError`. */
export async function streamDiscussion(
  id: string,
  onDone: (exam: ExamDetailResponse) => void,
  onError: (message: string) => void,
  { onChunk, replace = false }: DiscussionStreamOptions = {}
): Promise<Either.Either<void, ApiClientFailure>> {
  const fail = (error: ApiClientError | NetworkClientError) => {
    onError(error.message)
    return Either.left(error)
  }
  const interrupted = () =>
    fail(
      new ApiClientError({
        message: "Pembahasan tidak selesai diterima. Coba lagi.",
        code: "DISCUSSION_STREAM_ERROR",
        status: 500
      })
    )

  try {
    const response = await fetch(`${API_BASE}/exams/${id}/discussion${replace ? "?replace=true" : ""}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Length": "0" }
    })
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => ({})) as { message?: string; error?: string }
      const message = body.message ?? body.error ?? `Request failed (${response.status})`
      return fail(new ApiClientError({ message, code: "DISCUSSION_ERROR", status: response.status }))
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) return interrupted()
      const blocks = (buffer + decoder.decode(value, { stream: true })).split("\n\n")
      buffer = blocks.pop() ?? ""
      for (const block of blocks) {
        const { data, event } = parseEvent(block)
        if (event === "chunk") {
          const chunk = Schema.decodeUnknownEither(ChunkSchema)(data)
          if (Either.isRight(chunk)) onChunk?.(chunk.right.text)
        } else if (event === "done") {
          const decoded = Schema.decodeUnknownEither(DoneSchema)(data)
          if (Either.isLeft(decoded)) return interrupted()
          onDone(decoded.right)
          return Either.right(undefined)
        } else if (event === "error") {
          const error = Schema.decodeUnknownEither(ErrorSchema)(data)
          if (Either.isLeft(error)) return interrupted()
          return fail(
            new ApiClientError({ message: error.right.message, code: "DISCUSSION_STREAM_ERROR", status: 500 })
          )
        }
      }
    }
  } catch {
    return fail(new NetworkClientError({ message: "Failed to fetch" }))
  }
}

export const saveDiscussion = (id: string, discussionMd: string) =>
  fetchDecoded(`/exams/${id}/discussion`, ExamWithQuestionsSchema, {
    method: "PUT",
    body: JSON.stringify({ discussionMd } satisfies UpdateDiscussionInput)
  })
