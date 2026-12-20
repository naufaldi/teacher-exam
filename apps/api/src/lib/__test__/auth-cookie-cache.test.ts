import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const authSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../auth.ts"),
  "utf8"
)

describe("session cookie cache", () => {
  it("keeps cookieCache maxAge at five minutes or less", () => {
    expect(authSource).toMatch(/cookieCache:\s*\{\s*enabled:\s*true,\s*maxAge:\s*300\s*\}/)
    expect(authSource).not.toMatch(/60 \* 60 \* 24 \* 30/)
  })
})
