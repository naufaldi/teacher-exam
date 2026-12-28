import { Effect, Layer } from "effect"
import { ObjectStorage, ObjectStorageError } from "./object-storage"

const store = new Map<string, { data: Buffer; contentType: string }>()

export const MemoryObjectStorageLive = Layer.succeed(ObjectStorage, {
  putObject: (key, data, contentType) =>
    Effect.sync(() => {
      store.set(key, { data, contentType })
    }),
  getObject: (key) =>
    Effect.suspend(() => {
      const found = store.get(key)
      if (found === undefined) {
        return Effect.fail(new ObjectStorageError({ message: `Object not found: ${key}` }))
      }
      return Effect.succeed(found.data)
    }),
  requireObject: (key) =>
    store.has(key) ? Effect.void : Effect.fail(new ObjectStorageError({ message: `Object not found: ${key}` })),
  deleteObject: (key) =>
    Effect.sync(() => {
      store.delete(key)
    })
})
