import { expect, it } from "vitest"
import { indonesianRoots } from "../indonesian-roots"

function shareRoot(a: string, b: string) {
  const roots = indonesianRoots(a)
  return indonesianRoots(b).some((root) => roots.includes(root))
}

it.each([
  ["menguap", "penguapan"],
  ["menulis", "tulisan"],
  ["memilih", "pemilihan"],
  ["menari", "tarian"],
  ["mengirim", "kiriman"],
  ["menyapu", "sapu"],
  ["pecahan", "pecahannya"],
  ["perdagangan", "berdagang"],
  ["belajar", "pelajaran"],
  ["dibacakan", "membaca"]
])("treats %s and %s as forms of one word", (a, b) => {
  expect(shareRoot(a, b)).toBe(true)
})

it.each([
  ["tanah", "panah"],
  ["kelas", "gelas"],
  ["daun", "dan"],
  ["1945", "1946"]
])("keeps %s and %s apart", (a, b) => {
  expect(shareRoot(a, b)).toBe(false)
})

it("leaves short words and numbers as they are", () => {
  expect(["di", "ikan", "1945", "suku"].map((word) => indonesianRoots(word))).toEqual([
    ["di"],
    ["ikan"],
    ["1945"],
    ["suku"]
  ])
})
