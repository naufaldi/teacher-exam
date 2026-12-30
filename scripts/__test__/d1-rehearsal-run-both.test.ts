import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..")

describe("side-by-side D1 rehearsals", () => {
  let directory: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "d1-run-both-"))
    copyFileSync(join(repoRoot, "scripts/d1-rehearsal/run-both.sh"), join(directory, "run-both.sh"))
  })

  afterEach(() => rmSync(directory, { recursive: true, force: true }))

  test.each([
    { plain: 0, conflicting: 0, passes: true },
    { plain: 3, conflicting: 0, passes: false },
    { plain: 0, conflicting: 3, passes: false }
  ])("run.sh exit $plain and with-conflicting-env.sh exit $conflicting: passes $passes", (example) => {
    writeFileSync(join(directory, "run.sh"), `echo plain output; exit ${example.plain}\n`)
    writeFileSync(join(directory, "with-conflicting-env.sh"), `echo conflicting output; exit ${example.conflicting}\n`)

    const result = spawnSync("bash", [join(directory, "run-both.sh")], { encoding: "utf8" })

    expect(result.status === 0).toBe(example.passes)
    expect(result.stdout).toContain("plain output")
    expect(result.stdout).toContain("conflicting output")
  })
})
