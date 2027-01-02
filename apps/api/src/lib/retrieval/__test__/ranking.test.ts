import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import { chunkText } from "../chunk-text"
import { indonesianRoots } from "../indonesian-roots"
import { rankTopics } from "../select-chunks"
import { makeWordRanking } from "../word-ranking"

const contents = (text: string) => chunkText(text).map((chunk) => chunk.content)

it("cuts chunks at paragraph, sentence and word breaks, and at a fixed size otherwise", () => {
  const [one, two, three, four] = ["satu", "dua", "tiga", "empat"].map((word) => `${word} `.repeat(100).trim())
  expect(contents([one, two, three, four].join("\n\n"))).toEqual([[one, two, three].join("\n\n"), four])

  const lines = Array.from(
    { length: 60 },
    (_, i) => `baris nomor ${i} berisi uraian materi pelajaran${i % 4 === 3 ? "." : ""}`
  )
  const wrapped = contents(lines.join("\n"))
  expect(wrapped.length).toBeGreaterThan(1)
  for (const chunk of wrapped) {
    expect(chunk).toMatch(/^baris[\s\S]*\.$/)
    expect(chunk.length).toBeLessThanOrEqual(1500)
  }

  expect(new Set(contents("materi ".repeat(1000)).flatMap((chunk) => chunk.split(" ")))).toEqual(new Set(["materi"]))

  const unbroken = chunkText("x".repeat(14_000))
  expect(unbroken).toHaveLength(11)
  expect(unbroken[10]?.metadata["chunkIndex"]).toBe(10)
})

it.each([
  ["menguap", "penguapan", true],
  ["menulis", "tulisan", true],
  ["memilih", "pemilihan", true],
  ["menari", "tarian", true],
  ["mengirim", "kiriman", true],
  ["menyapu", "sapu", true],
  ["pecahan", "pecahannya", true],
  ["perdagangan", "berdagang", true],
  ["belajar", "pelajaran", true],
  ["dibacakan", "membaca", true],
  ["tanah", "panah", false],
  ["kelas", "gelas", false],
  ["daun", "dan", false],
  ["1945", "1946", false]
])("matches %s with %s: %s", (a, b, same) => {
  const roots = indonesianRoots(a)
  expect(indonesianRoots(b).some((root) => roots.includes(root))).toBe(same)
})

it("leaves short words and numbers as they are", () => {
  expect(["di", "ikan", "1945", "suku"].map((word) => indonesianRoots(word))).toEqual([
    ["di"],
    ["ikan"],
    ["1945"],
    ["suku"]
  ])
})

it("ranks the passage on the topic first across word forms and common filler words", () => {
  const filler = "Diskusikan jawaban di dalam kelompok dan tuliskan di buku tugas dengan rapi dan benar. ".repeat(12)
  const texts = Array.from({ length: 60 }, () => filler)
  texts[30] = `${filler}Air laut menguap karena panas matahari.`
  texts[46] = `Fosil ditemukan pada batuan Sangiran. ${"Lapisan sedimen menyimpan sisa makhluk purba. ".repeat(20)}`
  const [inflected, diluted] = rankTopics(texts, ["penguapan", "fosil di dalam buku dan tugas"])
  expect(inflected?.matches[0]).toBe(30)
  expect(diluted?.matches[0]).toBe(46)
})

it("keeps memory flat when a very long topic list matches almost nothing", () => {
  setFlagsFromString("--expose-gc")
  const collectGarbage = runInNewContext("gc") as () => void
  const heapMegabytes = () => {
    collectGarbage()
    return process.memoryUsage().heapUsed / 1024 / 1024
  }
  const query = Array.from({ length: 30_000 }, (_, index) => `x${index}q`).join(" ")
  const ranking = makeWordRanking([query])
  const before = heapMegabytes()
  for (let index = 0; index < 1200; index++) ranking.add(index === 700 ? "bab tentang x29999q" : "isi buku lain")
  expect(heapMegabytes() - before).toBeLessThan(20)
  const scores = ranking.scores()[0] ?? []
  expect(scores.flatMap((score, index) => score > 0 ? [index] : [])).toEqual([700])
})
