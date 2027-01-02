import { expect, it } from "vitest"
import { fromWireQuestions, generatedQuestionsWireSchema } from "../generated-questions-wire"

type Node = Record<string, any>

function violations(node: Node, path = "$"): Array<string> {
  if (node["$ref"] !== undefined) return []
  if (Array.isArray(node["anyOf"])) {
    return node["anyOf"].flatMap((branch: Node, i: number) => violations(branch, `${path}|${i}`))
  }
  if (typeof node["type"] !== "string") return [`${path}: untyped`]
  if (node["type"] === "array") return violations(node["items"], `${path}[]`)
  if (node["type"] !== "object") return []
  const keys = Object.keys(node["properties"])
  const own = [
    ...(JSON.stringify([...node["required"]].sort()) === JSON.stringify([...keys].sort()) ? [] : [`${path}: required`]),
    ...(node["additionalProperties"] === false ? [] : [`${path}: additionalProperties`])
  ]
  return [...own, ...keys.flatMap((key) => violations(node["properties"][key], `${path}.${key}`))]
}

it.each([true, false])("requires and types every property (figures: %s)", (figures) => {
  const schema = generatedQuestionsWireSchema(figures)
  expect(schema["type"]).toBe("object")
  expect(violations(schema)).toEqual([])
  if (figures) expect(violations((schema["$defs"] as Node)["figure"])).toEqual([])
  expect(JSON.stringify(schema).includes("coordinate_plane")).toBe(figures)
})

it("maps null wire fields back to omitted domain fields", () => {
  expect(fromWireQuestions([{
    _tag: "mcq_single",
    cognitive_level: null,
    figure: { type: "circle", radius: 7, label: null, measure: { kind: "area", pi: null } }
  }, { _tag: "true_false", cognitive_level: "C2", figure: null }])).toEqual([
    { _tag: "mcq_single", figure: { type: "circle", radius: 7, measure: { kind: "area" } } },
    { _tag: "true_false", cognitive_level: "C2" }
  ])
})
