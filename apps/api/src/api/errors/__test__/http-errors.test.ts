import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { ApiUnauthorizedSimple } from "../http"

describe("HttpApi error schemas", () => {
  it("encodes ApiUnauthorizedSimple without code field", () => {
    const encoded = Schema.encodeSync(ApiUnauthorizedSimple)(new ApiUnauthorizedSimple({ error: "Unauthorized" }))
    expect(encoded).toEqual({ error: "Unauthorized", _tag: "ApiUnauthorizedSimple" })
  })
})
