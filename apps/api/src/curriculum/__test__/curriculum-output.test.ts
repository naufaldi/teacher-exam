import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { listExtractionTargets } from "../../../scripts/lib/curriculum-extract-targets"
import { REQUIRED_FIELDS } from "../../../scripts/lib/merge-bab"
import { readBabManifestDrift } from "../bab-index"
import { CURRICULUM_CORPUS } from "../corpus"
import { CURRICULUM_MANIFEST } from "../manifest"

const MD_DIR = join(process.cwd(), "src/curriculum/md")
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"]

/** Minimum number of chapters per book, indexed by grade. */
const MIN_BAB: Record<string, ReadonlyArray<number>> = {
  bahasa_indonesia: [0, 8, 8, 4, 0, 4, 8],
  pendidikan_pancasila: [0, 4, 4, 0, 4, 4, 7],
  ipas: [0, 0, 0, 8, 8, 4, 6],
  bahasa_inggris: [0, 0, 0, 6, 6, 6, 6],
  matematika: [0, 8, 8, 5, 5, 5, 4]
}
const books = listExtractionTargets(CURRICULUM_MANIFEST)

it("extracts exactly the books with a known chapter count", () => {
  const expected = Object.entries(MIN_BAB).flatMap(([subject, counts]) =>
    counts.flatMap((count, grade) => count > 0 ? [`${subject.replace(/_/g, "-")}-kelas-${grade}`] : [])
  )
  expect(books.map((book) => book.slug)).toEqual(expected)
})

it.each(books)("$slug matches the output schema", ({ grade, slug, subject, subjectKey }) => {
  const text = readFileSync(join(MD_DIR, `${slug}.md`), "utf8")
  const minBab = MIN_BAB[subjectKey]?.[grade] ?? Infinity
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0
  expect(Buffer.byteLength(text)).toBeGreaterThan(5 * 1024)
  expect(Buffer.byteLength(text)).toBeLessThan(200 * 1024)

  const labels = subjectKey === "ipas" ? `${subject}|Ilmu Pengetahuan Alam dan Sosial` : subject
  expect(text).toMatch(new RegExp(`^# (${labels}) — Kelas (${grade}|${ROMAN[grade]}) `, "m"))
  expect(text).toMatch(/^## Capaian Pembelajaran$/m)
  expect(text.match(/^## Capaian Pembelajaran\s*\n([\s\S]*?)(?=^## )/m)?.[1]).toMatch(/^\s*- /m)

  const babs = [...text.matchAll(/^## Bab (\d+):/gm)].map((match) => Number(match[1]))
  expect(babs.length).toBeGreaterThanOrEqual(minBab)
  expect(babs).toEqual(babs.map((_, i) => i + 1))
  for (const field of REQUIRED_FIELDS) {
    expect(count(new RegExp(`^\\*\\*${field}:\\*\\*`, "gm")), field).toBeGreaterThanOrEqual(minBab)
  }
  expect(text).not.toMatch(/Sample teks bacaan/i)
})

it("bundles exactly the markdown files, byte for byte, matching the chapter manifest", () => {
  const files = readdirSync(MD_DIR).filter((file) => file.endsWith(".md")).sort()
  expect(Object.keys(CURRICULUM_CORPUS).sort()).toEqual(files)
  for (const file of files) expect(CURRICULUM_CORPUS[file], file).toBe(readFileSync(join(MD_DIR, file), "utf8"))
  expect(readBabManifestDrift()).toEqual([])
})
