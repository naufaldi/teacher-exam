import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { createR2BindingObjectStorage, type R2BucketBinding } from "../object-storage-r2-binding"

function recordingBucket(): {
  bucket: R2BucketBinding
  puts: Array<{ key: string; bytes: Array<number>; contentType?: string }>
} {
  const puts: Array<{ key: string; bytes: Array<number>; contentType?: string }> = []
  const bucket: R2BucketBinding = {
    put: async (key, value, options) => {
      puts.push({
        key,
        bytes: Array.from(value),
        ...(options?.httpMetadata?.contentType === undefined ? {} : { contentType: options.httpMetadata.contentType })
      })
      return null
    },
    get: async () => null,
    head: async () => null,
    delete: async () => undefined
  }
  return { bucket, puts }
}

describe("R2 binding object storage", () => {
  it("stores exactly the bytes of a Buffer that is a slice of a larger allocation", async () => {
    const { bucket, puts } = recordingBucket()
    const backing = Buffer.from([9, 9, 9, 0x25, 0x50, 0x44, 0x46, 7, 7])
    const slice = backing.subarray(3, 7)

    await Effect.runPromise(
      createR2BindingObjectStorage(bucket).putObject("documents/u/d/original.pdf", slice, "application/pdf")
    )

    expect(puts).toEqual([{
      key: "documents/u/d/original.pdf",
      bytes: [0x25, 0x50, 0x44, 0x46],
      contentType: "application/pdf"
    }])
  })
})
