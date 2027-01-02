import { Either, Schema } from "effect"
import { expect, it } from "vitest"

export type AnySchema = Schema.Schema.AnyNoContext
/** A label, a schema, inputs it accepts and inputs it rejects. */
export type LimitCase = [string, AnySchema, Array<unknown>, Array<unknown>]

export const NOW = "2026-01-01T00:00:00.000Z"
export const OPTIONS = { a: "Jakarta", b: "Bandung", c: "Surabaya", d: "Medan" }
export const text = (length: number) => "x".repeat(length)
export const statements = (count: number) => Array.from({ length: count }, (_, i) => ({ text: `p${i}`, answer: true }))

export const accepts = (schema: AnySchema, input: unknown) => Either.isRight(Schema.decodeUnknownEither(schema)(input))
export const decode = (schema: AnySchema, input: unknown): unknown => Schema.decodeUnknownSync(schema)(input)

/** Returns a builder that patches `base`. */
export const patcher = (base: object) => (patch: object = {}) => ({ ...base, ...patch })

/** Checks that each input decodes unchanged. */
export function keepsFields(cases: Array<[string, AnySchema, unknown]>) {
  it.each(cases)("keeps every field of %s", (_label, schema, input) => {
    expect(decode(schema, input)).toEqual(input)
  })
}

/** Checks accepted and rejected inputs per rule. */
export function enforcesLimits(cases: Array<LimitCase>) {
  it.each(cases)("enforces %s", (_label, schema, valid, invalid) => {
    expect(valid.filter((input) => !accepts(schema, input))).toEqual([])
    expect(invalid.filter((input) => accepts(schema, input))).toEqual([])
  })
}
