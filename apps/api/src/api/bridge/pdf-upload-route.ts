import { Effect, Layer } from "effect"
import { AuthServiceLive } from "../services/auth-service"
import { databaseRuntime, getSharedDatabaseLayer } from "../services/bootstrap-db"
import { ObjectStorageLive } from "../services/object-storage-live"
import { makePdfUploadHandlers } from "./pdf-upload-handlers"

const handlers = makePdfUploadHandlers((effect) =>
  databaseRuntime.runPromise(
    effect.pipe(Effect.provide(Layer.mergeAll(getSharedDatabaseLayer(), ObjectStorageLive, AuthServiceLive)))
  )
)

export const handlePdfUploadGetList = handlers.getList
export const handlePdfUploadGetDetail = handlers.getDetail
export const handlePdfUploadDelete = handlers.remove
export const handlePdfUploadPost = handlers.post
