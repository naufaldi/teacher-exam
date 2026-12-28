import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { AuthService } from "../../services/auth-service"
import { makePdfUploadHandlers, type PdfUploadRunner } from "../pdf-upload-handlers"

const MAX_PDF_BYTES = 10 * 1024 * 1024

function handlersFor(userId: string) {
  const run: PdfUploadRunner = (effect) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(AuthService, {
          getSession: () =>
            Effect.succeed({ user: { id: userId, email: `${userId}@example.com` }, session: { id: "s", userId } }),
          signInEmail: () => Effect.die("unused")
        })
      ) as Effect.Effect<never, never, never>
    )
  return makePdfUploadHandlers(run)
}

function oversizedStreamThatNeverEnds(): { body: ReadableStream<Uint8Array>; cancelled: () => boolean } {
  let sent = false
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) return new Promise(() => undefined)
      sent = true
      controller.enqueue(new Uint8Array(MAX_PDF_BYTES + 128 * 1024))
      return undefined
    },
    cancel() {
      cancelled = true
    }
  })
  return { body, cancelled: () => cancelled }
}

function upload(body: ReadableStream<Uint8Array>, headers: Record<string, string>): Request {
  return new Request("http://localhost/api/pdf-uploads", {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=batas", ...headers },
    body,
    duplex: "half"
  } as RequestInit)
}

describe("PDF upload handler body limit", () => {
  it.each(["-1", "abc", "1e8", ""])(
    "counts the body when Content-Length is %j and rejects it once it passes the limit",
    async (contentLength) => {
      const { body, cancelled } = oversizedStreamThatNeverEnds()
      const request = upload(body, contentLength === "" ? {} : { "content-length": contentLength })

      const response = await handlersFor(`guru-${contentLength || "none"}`).post(request)

      expect(response.status).toBe(413)
      expect(await response.json()).toEqual({ error: "Ukuran PDF maksimal 10 MB." })
      expect(cancelled()).toBe(true)
    },
    10_000
  )

  it("rejects a declared Content-Length over the limit without reading the body", async () => {
    const { body } = oversizedStreamThatNeverEnds()
    let pulled = false
    const watched = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          pulled = true
          controller.enqueue(chunk)
        }
      })
    )

    const response = await handlersFor("guru-declared").post(
      upload(watched, { "content-length": String(MAX_PDF_BYTES + 64 * 1024 + 1) })
    )

    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: "Ukuran PDF maksimal 10 MB." })
    expect(pulled).toBe(false)
  })
})
