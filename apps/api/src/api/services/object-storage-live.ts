import * as NodeContext from "@effect/platform-node/NodeContext"
import { Effect, Layer } from "effect"
import type { ObjectStorage } from "./object-storage"

export type ObjectStorageBackend = "filesystem" | "r2" | "memory"

export function resolveObjectStorageBackend(): ObjectStorageBackend {
  const backend = process.env["OBJECT_STORAGE_BACKEND"]?.trim().toLowerCase() ?? "filesystem"
  if (backend === "filesystem" || backend === "r2" || backend === "memory") {
    return backend
  }
  throw new Error(`Invalid OBJECT_STORAGE_BACKEND: ${backend}. Expected "filesystem", "r2", or "memory".`)
}

export function createObjectStorageLayer(): Layer.Layer<ObjectStorage> {
  const backend = resolveObjectStorageBackend()
  if (backend === "r2") {
    return Layer.unwrapEffect(
      Effect.promise(() => import("./object-storage-r2")).pipe(
        Effect.map(({ R2ObjectStorageLive }) => R2ObjectStorageLive)
      )
    )
  }
  if (backend === "memory") {
    return Layer.unwrapEffect(
      Effect.promise(() => import("./object-storage-memory")).pipe(
        Effect.map(({ MemoryObjectStorageLive }) => MemoryObjectStorageLive)
      )
    )
  }
  return Layer.unwrapEffect(
    Effect.promise(() => import("./object-storage-filesystem")).pipe(
      Effect.map(({ FilesystemObjectStorageLive }) =>
        FilesystemObjectStorageLive.pipe(Layer.provide(NodeContext.layer))
      )
    )
  )
}

/** Production/dev selector: filesystem locally, R2 when OBJECT_STORAGE_BACKEND=r2. */
export const ObjectStorageLive = createObjectStorageLayer()
