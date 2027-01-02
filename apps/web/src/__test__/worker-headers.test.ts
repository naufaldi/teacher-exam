import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const publicDir = join(process.cwd(), "public")

function headerRules(): Map<string, Array<string>> {
  const rules = new Map<string, Array<string>>()
  let current: Array<string> = []
  for (const line of readFileSync(join(publicDir, "_headers"), "utf8").split("\n")) {
    if (line.trim() === "") continue
    if (line.startsWith("/")) {
      current = []
      rules.set(line.trim(), current)
    } else {
      current.push(line.trim())
    }
  }
  return rules
}

describe("Workers static asset headers", () => {
  it("caches hashed build assets as immutable", () => {
    expect(headerRules().get("/assets/*")).toEqual(["Cache-Control: public, max-age=31536000, immutable"])
  })

  it("keeps unhashed public files under /assets revalidating", () => {
    const rules = headerRules()
    for (const name of readdirSync(join(publicDir, "assets"))) {
      expect(rules.get(`/assets/${name}`)).toEqual([
        "! Cache-Control",
        "Cache-Control: public, max-age=0, must-revalidate"
      ])
    }
  })
})
