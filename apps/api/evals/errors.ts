import { Data, Effect, Schema } from "effect"
import { readFileSync } from "node:fs"

export class EvalError extends Data.TaggedError("EvalError")<{ readonly message: string }> {}

export const evalError = (message: string) => new EvalError({ message })

/** Runs a throwing call and reports its failure as an EvalError. */
export const attempt = <A>(what: string, run: () => A): Effect.Effect<A, EvalError> =>
  Effect.try({
    try: run,
    catch: (cause) => evalError(`${what}: ${cause instanceof Error ? cause.message : String(cause)}`)
  })

/** Decodes untrusted input with an Effect Schema. */
export const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown, what: string): Effect.Effect<A, EvalError> =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError((error) => evalError(`Invalid ${what}: ${error.message}`)))

/** Reads and decodes a JSON file. */
export const readJson = <A, I>(path: string | URL, schema: Schema.Schema<A, I>): Effect.Effect<A, EvalError> =>
  Effect.gen(function*() {
    const raw = yield* attempt(`Cannot read ${path}`, () => JSON.parse(readFileSync(path, "utf8")) as unknown)
    return yield* decode(schema, raw, String(path))
  })
