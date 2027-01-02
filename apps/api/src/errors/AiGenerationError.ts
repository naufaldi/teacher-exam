import { Data } from "effect"

export type AiFailureKind = "auth" | "transient" | "timeout" | "schema_rejected" | "decode_failed" | "fatal"

export class AiGenerationError extends Data.TaggedError("AiGenerationError")<{
  cause: unknown
  kind?: AiFailureKind
}> {}
