import { FigureSpecSchema, GeneratedQuestionSchema } from "@teacher-exam/shared"
import { JSONSchema, Schema } from "effect"

type JsonNode = Record<string, unknown>

const KEPT_KEYWORDS = ["type", "enum", "minimum", "maximum", "minItems", "maxItems"] as const

function nullable(node: JsonNode): JsonNode {
  const branches = Array.isArray(node["anyOf"]) ? node["anyOf"] : [node]
  return { anyOf: [...branches, { type: "null" }] }
}

function toStrict(
  node: JsonNode,
  defs: Record<string, JsonNode>,
  overrides: Record<string, JsonNode | null> = {}
): JsonNode {
  const ref = node["$ref"]
  if (typeof ref === "string") return toStrict(defs[ref.replace("#/$defs/", "")] ?? {}, defs, overrides)
  if (Array.isArray(node["anyOf"])) {
    return { anyOf: (node["anyOf"] as Array<JsonNode>).map((branch) => toStrict(branch, defs, overrides)) }
  }
  const strict: JsonNode = {}
  for (const key of KEPT_KEYWORDS) {
    if (node[key] !== undefined) strict[key] = node[key]
  }
  if (node["type"] === "array") strict["items"] = toStrict(node["items"] as JsonNode, defs, overrides)
  if (node["type"] === "object") {
    const required = new Set((node["required"] as Array<string> | undefined) ?? [])
    const properties: Record<string, JsonNode> = {}
    for (const [key, child] of Object.entries(node["properties"] as Record<string, JsonNode>)) {
      const override = overrides[key]
      if (override === null) continue
      const value = override ?? toStrict(child, defs, overrides)
      properties[key] = required.has(key) ? value : nullable(value)
    }
    strict["properties"] = properties
    strict["required"] = Object.keys(properties)
    strict["additionalProperties"] = false
  }
  return strict
}

function strictSchemaOf(schema: Schema.Schema.Any, overrides?: Record<string, JsonNode | null>): JsonNode {
  const document = JSONSchema.make(schema) as unknown as JsonNode
  return toStrict(document, (document["$defs"] as Record<string, JsonNode> | undefined) ?? {}, overrides)
}

function buildWireSchema(figures: boolean): JsonNode {
  const figure = figures ? { $ref: "#/$defs/figure" } : null
  const schema = strictSchemaOf(Schema.Struct({ questions: Schema.Array(GeneratedQuestionSchema) }), { figure })
  return figures ? { ...schema, $defs: { figure: strictSchemaOf(FigureSpecSchema) } } : schema
}

const WIRE_SCHEMAS = { withFigures: buildWireSchema(true), withoutFigures: buildWireSchema(false) }

/**
 * Provider-facing JSON Schema for generated questions that meets OpenAI strict mode:
 * every property is typed and required, and optional domain fields become nullable.
 */
export function generatedQuestionsWireSchema(figures: boolean): JsonNode {
  return figures ? WIRE_SCHEMAS.withFigures : WIRE_SCHEMAS.withoutFigures
}

/** Lenient envelope decoded on the OpenAI path, so each item can be validated on its own. */
export const WireQuestionsEnvelopeSchema = Schema.Struct({ questions: Schema.Array(Schema.Unknown) })

/** Same envelope as {@link WireQuestionsEnvelopeSchema}, sent with the figure-free wire schema. */
export const WireQuestionsNoFiguresEnvelopeSchema = Schema.Struct({ questions: Schema.Array(Schema.Unknown) })

/** Returns the strict wire schema registered for a decode envelope, if any. */
export function wireSchemaFor(schema: object): JsonNode | undefined {
  if (schema === WireQuestionsEnvelopeSchema) return WIRE_SCHEMAS.withFigures
  if (schema === WireQuestionsNoFiguresEnvelopeSchema) return WIRE_SCHEMAS.withoutFigures
  return undefined
}

function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => dropNulls(item))
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value).filter(([, child]) => child !== null).map(([key, child]) => [key, dropNulls(child)])
  )
}

/** Maps wire questions to the domain shape by dropping null placeholders. */
export function fromWireQuestions(questions: ReadonlyArray<unknown>): Array<unknown> {
  return questions.map((question) => dropNulls(question))
}
