import { Effect, Layer } from "effect"
import { ObjectStorage, ObjectStorageError, type ObjectStorageService } from "./object-storage"

/** The subset of the Workers R2 bucket binding the app uses. */
export type R2BucketBinding = {
  put: (
    key: string,
    value: Uint8Array,
    options?: { readonly httpMetadata?: { readonly contentType?: string } }
  ) => Promise<unknown>
  get: (key: string) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer> } | null>
  head: (key: string) => Promise<unknown>
  delete: (key: string) => Promise<void>
}

export const missingR2BindingMessage = "Missing R2 binding FILES. Bind the teacher-exam R2 bucket to this Worker."

function storageError(key: string, action: string, cause: unknown): ObjectStorageError {
  return new ObjectStorageError({ message: `Failed to ${action} object in R2: ${key}`, cause })
}

export function createR2BindingObjectStorage(bucket: R2BucketBinding | undefined): ObjectStorageService {
  if (bucket === undefined) {
    const missing = () => Effect.fail(new ObjectStorageError({ message: missingR2BindingMessage }))
    return { putObject: missing, getObject: missing, requireObject: missing, deleteObject: missing }
  }
  return {
    putObject: (key, data, contentType) =>
      Effect.tryPromise({
        try: () =>
          bucket.put(key, new Uint8Array(data.buffer, data.byteOffset, data.byteLength), {
            httpMetadata: { contentType }
          }),
        catch: (cause) => storageError(key, "write", cause)
      }).pipe(Effect.asVoid),
    getObject: (key) =>
      Effect.gen(function*() {
        const object = yield* Effect.tryPromise({
          try: () => bucket.get(key),
          catch: (cause) => storageError(key, "read", cause)
        })
        if (object === null) {
          return yield* Effect.fail(new ObjectStorageError({ message: `Object not found: ${key}` }))
        }
        const bytes = yield* Effect.tryPromise({
          try: () => object.arrayBuffer(),
          catch: (cause) => storageError(key, "read", cause)
        })
        return Buffer.from(bytes)
      }),
    requireObject: (key) =>
      Effect.gen(function*() {
        const object = yield* Effect.tryPromise({
          try: () => bucket.head(key),
          catch: (cause) => storageError(key, "read", cause)
        })
        if (object === null) {
          return yield* Effect.fail(new ObjectStorageError({ message: `Object not found: ${key}` }))
        }
      }),
    deleteObject: (key) =>
      Effect.tryPromise({
        try: () => bucket.delete(key),
        catch: (cause) => storageError(key, "delete", cause)
      })
  }
}

export function R2BindingObjectStorageLive(bucket: R2BucketBinding | undefined): Layer.Layer<ObjectStorage> {
  return Layer.succeed(ObjectStorage, createR2BindingObjectStorage(bucket))
}
