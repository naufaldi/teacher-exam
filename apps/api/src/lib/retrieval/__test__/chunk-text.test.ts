import { expect, it } from "vitest"
import { chunkText } from "../chunk-text"

const paragraph = (word: string) => `${word} `.repeat(100).trim()

it("cuts at a paragraph break and does not repeat text across it", () => {
  const text = [paragraph("satu"), paragraph("dua"), paragraph("tiga"), paragraph("empat")].join("\n\n")
  expect(chunkText(text).map((chunk) => chunk.content)).toEqual([
    [paragraph("satu"), paragraph("dua"), paragraph("tiga")].join("\n\n"),
    paragraph("empat")
  ])
})

it("cuts hard-wrapped PDF text after the end of a sentence", () => {
  const lines = Array.from(
    { length: 60 },
    (_, i) => `baris nomor ${i} berisi uraian materi pelajaran${i % 4 === 3 ? "." : ""}`
  )
  const chunks = chunkText(lines.join("\n"))
  expect(chunks.length).toBeGreaterThan(1)
  for (const chunk of chunks) {
    expect(chunk.content.endsWith(".")).toBe(true)
    expect(chunk.content.startsWith("baris")).toBe(true)
    expect(chunk.content.length).toBeLessThanOrEqual(1500)
  }
})

it("does not cut inside a word", () => {
  const chunks = chunkText("materi ".repeat(1000))
  for (const chunk of chunks) expect(chunk.content.split(" ").every((word) => word === "materi")).toBe(true)
})

it("falls back to fixed cuts with overlap for text without breaks", () => {
  const chunks = chunkText("x".repeat(14_000))
  expect(chunks).toHaveLength(11)
  expect(chunks[10]?.metadata["chunkIndex"]).toBe(10)
})
