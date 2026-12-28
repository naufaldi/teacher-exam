import * as NodeContext from "@effect/platform-node/NodeContext"
import * as HttpServer from "@effect/platform/HttpServer"
import { Layer } from "effect"
import { getSharedDatabaseLayer } from "../api/services/bootstrap-db"
import { CurriculumServiceLive } from "../api/services/curriculum-service"
import { ObjectStorageLive } from "../api/services/object-storage-live"
import { createTelemetryLayer } from "../api/telemetry"
import { makeApiLayer, makeCoreLive } from "./api-composition"

const CoreLive = makeCoreLive(getSharedDatabaseLayer())

const SupportingLive = Layer.mergeAll(
  NodeContext.layer,
  CurriculumServiceLive,
  ObjectStorageLive,
  createTelemetryLayer()
)

export const HttpApiLayer = makeApiLayer(CoreLive, SupportingLive)

export function createWebHandlerLayer(extraLayers: Layer.Layer<never> = Layer.empty) {
  return HttpApiLayer.pipe(
    Layer.provideMerge(extraLayers),
    Layer.provideMerge(HttpServer.layerContext)
  )
}
