import { Effect, Layer } from "effect"
import { AuthServiceLive } from "../services/auth-service"
import { databaseRuntime, getSharedDatabaseLayer } from "../services/bootstrap-db"
import { ObjectStorageLive } from "../services/object-storage-live"
import { makePdfUploadHandlers } from "./pdf-upload-handlers"

export const nodePdfUploads = makePdfUploadHandlers((effect) =>
  databaseRuntime.runPromise(
    effect.pipe(Effect.provide(Layer.mergeAll(getSharedDatabaseLayer(), ObjectStorageLive, AuthServiceLive)))
  )
)
