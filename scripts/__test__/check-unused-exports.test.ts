import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, expect, it } from "vitest"

const checker = "../check-unused-exports.mjs"
let root = ""

function repo(files: Record<string, string>) {
  root = mkdtempSync(join(tmpdir(), "unused-exports-"))
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), body)
  }
  return root
}

afterEach(() => rmSync(root, { recursive: true, force: true }))

const files = {
  "apps/api/package.json": "{}",
  "packages/shared/package.json": JSON.stringify({ name: "@teacher-exam/shared", exports: { ".": "./src/index.ts" } }),
  "packages/shared/src/index.ts": "export * from \"./a.js\"\nexport { b as renamed } from \"./b\"",
  "packages/shared/src/a.ts": [
    "export const used = 1",
    "export const dead = 2",
    "export const local = 3",
    "export const tested = 4",
    "export const sum = local + 1",
    "export const ASchema = {}",
    "export type A = typeof ASchema.Type",
    "const hidden = 5",
    "export { hidden }",
    "export const DeadSchema = {}",
    "export type Dead = typeof DeadSchema.Type"
  ].join("\n"),
  "packages/shared/src/b.ts": "export const b = 1",
  "packages/shared/src/__test__/a.test.ts": "import { tested } from \"../a\"\nconsole.log(tested)",
  "apps/api/src/lazy.ts": "export const lazy = 1\nexport const notLazy = 2",
  "apps/api/src/all.ts": "export const one = 1\nexport const two = 2",
  "apps/api/src/worker.ts": "export const handler = 1",
  "apps/api/src/main.ts": [
    "import { used, sum, ASchema, renamed } from \"@teacher-exam/shared\"",
    "import * as all from \"./all\"",
    "const { lazy } = await import(\"./lazy\")",
    "console.log(used, sum, ASchema, renamed, all, lazy)"
  ].join("\n")
}

it("reports exports nothing uses, following barrels, aliases and dynamic imports", async () => {
  const { findUnusedExports } = await import(checker)
  const names = (options?: object) =>
    findUnusedExports(root, options).map((found: { file: string; name: string }) => `${found.file}:${found.name}`)
  repo(files)
  const dead = [
    "apps/api/src/lazy.ts:notLazy",
    "packages/shared/src/a.ts:dead",
    "packages/shared/src/a.ts:hidden",
    "packages/shared/src/a.ts:DeadSchema"
  ]
  expect(names()).toEqual(dead)
  expect(names({ ignoreTests: true })).toEqual([
    ...dead.slice(0, 2),
    "packages/shared/src/a.ts:tested",
    ...dead.slice(2)
  ])
  expect(names({ includeLocal: true })).toEqual([
    ...dead.slice(0, 2),
    "packages/shared/src/a.ts:local",
    ...dead.slice(2)
  ])
})
