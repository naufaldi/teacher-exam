import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, matchesGlob } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"
import config from "../../vitest.config"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..")
const sources = ["apps/api/src", "apps/api/scripts", "packages/db/src", "packages/shared/src"]
const sharedInstance = /(?:from|import\()\s*"((?:effect|@effect\/|drizzle-orm|better-auth)[^"]*)"/g

it("bundles every imported Effect, Drizzle and Better Auth entry, so a test file loads one copy of each", () => {
  const imported = new Set(
    sources.flatMap((source) =>
      readdirSync(join(repoRoot, source), { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".ts"))
        .flatMap((name) => [...readFileSync(join(repoRoot, source, name), "utf8").matchAll(sharedInstance)])
        .map((match) => match[1]!)
    )
  )
  const bundled = config.test?.deps?.optimizer?.ssr?.include ?? []

  expect(imported).toContain("effect")
  expect([...imported].filter((entry) => !bundled.some((pattern) => matchesGlob(entry, pattern)))).toEqual([])
})
