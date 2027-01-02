import type * as HttpServerRequest from "@effect/platform/HttpServerRequest"

const sessions = new WeakMap<object, Promise<unknown>>()

/** Runs `load` once per HTTP request and shares its result across middlewares. */
export function oncePerRequest<T>(
  request: HttpServerRequest.HttpServerRequest,
  load: () => Promise<T>
): Promise<T> {
  const key = request.source ?? request
  const cached = sessions.get(key)
  if (cached) return cached as Promise<T>
  const loaded = load()
  sessions.set(key, loaded)
  return loaded
}
