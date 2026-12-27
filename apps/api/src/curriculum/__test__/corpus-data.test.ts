import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { CURRICULUM_CORPUS } from "../corpus"

const mdDir = join(process.cwd(), "src/curriculum/md")

describe("bundled curriculum corpus", () => {
  test("holds exactly the markdown files in src/curriculum/md, byte for byte", () => {
    const files = readdirSync(mdDir).filter((file) => file.endsWith(".md")).sort()
    expect(Object.keys(CURRICULUM_CORPUS).sort()).toEqual(files)
    for (const file of files) {
      expect(CURRICULUM_CORPUS[file], file).toBe(readFileSync(join(mdDir, file), "utf8"))
    }
  })
})
