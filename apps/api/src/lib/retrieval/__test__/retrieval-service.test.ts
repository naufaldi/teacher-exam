import { Effect, Either } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestApp, type TestApp } from "../../../__test__/sqlite-test-app"
import { TestCurriculumLayer } from "../../../api/services/curriculum-service"
import { resolveRetrievalContext } from "../retrieval-service"

const FILLER = "Kalimat pengisi untuk memperpanjang bacaan ini. ".repeat(24)
const paragraph = (text: string) => `${text} ${FILLER}`.trim()

const BOOK = [
  "# Buku Contoh",
  ...[
    ["Pecahan", "Pecahan senilai memiliki nilai sama."],
    ["Bangun", "Luas persegi dihitung dari sisinya."],
    ["Peluang", "Peluang munculnya angka pada dadu."],
    ["Data", "Diagram batang menyajikan hasil panen."]
  ].map(([title, fact], bab) =>
    `## Bab ${bab + 1}: ${title}\n` +
    Array.from({ length: 12 }, (_, i) => paragraph(i === 6 ? fact! : `Bagian ${bab + 1}.${i}.`)).join("\n\n")
  )
].join("\n\n")

let app: TestApp
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  app = createTestApp({ driver: "d1" })
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

function seed(contents: ReadonlyArray<string>, upload: { id?: string; userId?: string } = {}, on = app) {
  const { id } = on.seed.pdfUpload({ id: "pdf", ...upload })
  const insert = on.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'teacher_pdf',?,?)"
  )
  on.store.transaction(() =>
    contents.forEach((content, i) =>
      insert.run(`${id}-${contents.length - i}`, id, content, JSON.stringify({ page: i + 1 }))
    )
  )()
}

const pages = (facts: Readonly<Record<number, string>> = {}, count = 60, filler = paragraph) =>
  Array.from({ length: count }, (_, i) => filler(facts[i + 1] ?? `Halaman ${i + 1}.`))

type Input = Partial<Parameters<typeof resolveRetrievalContext>[0]>

const retrieve = (input: Input, book = BOOK) =>
  resolveRetrievalContext({
    userId: "teacher",
    sourceMode: "default",
    subject: "matematika",
    grade: 5,
    topics: [],
    ...input
  }).pipe(Effect.provide(TestCurriculumLayer(book)))
const run = (input: Input, book = BOOK, on = app) => on.run(retrieve(input, book))
const failure = async (input: Input) => {
  const result = await app.run(Effect.either(retrieve(input)))
  return Either.isLeft(result) ? result.left._tag : undefined
}

const pdfInput = (freeTopic: string, extra: Input = {}): Input => ({
  sourceMode: "pdf_guru",
  topics: [freeTopic],
  freeTopic,
  pdfUploadId: "pdf",
  ...extra
})
const pdf = (freeTopic: string, extra: Input = {}) => run(pdfInput(freeTopic, extra))
const pagesOf = (text: string) => [...text.matchAll(/\[hal\. (\d+)\]/g)].map((match) => Number(match[1]))
const range = (from: number, count: number, step = 1) => Array.from({ length: count }, (_, i) => from + i * step)
const chunkReads = () => app.prepared.filter((query) => /^select/i.test(query) && /from "document_chunks"/i.test(query))

describe("PDF retrieval", () => {
  it("reserves places for every topic, listed or comma-separated, in one read", async () => {
    const crowded = Object.fromEntries(range(1, 30).map((page) => [page, "Fotosintesis klorofil fotosintesis."]))
    seed(pages({ ...crowded, 50: "Gunung berapi meletus." }))
    seed([paragraph("Gunung gunung gunung.")], { id: "other-pdf" })
    const listed = await run(pdfInput("", { topics: ["fotosintesis klorofil", "gunung"] }))
    expect(chunkReads()).toHaveLength(1)
    const free = await pdf("fotosintesis klorofil, gunung")
    expect(pagesOf(listed.curriculumText)).toContain(50)
    expect(listed.curriculumText).not.toContain("Gunung gunung")
    expect(listed.summary).toMatchObject({ topics: 2, steps: ["bm25", "per-topic"] })
    expect(free).toEqual(listed)
  })

  it("fills around a lone match in document order and scales with the question count up to a cap", async () => {
    seed(pages({ 47: "Fosil ditemukan di Sangiran." }))
    const { curriculumText, summary } = await pdf("fosil")
    expect(pagesOf(curriculumText)).toEqual(range(40, 15))
    expect(summary).toMatchObject({
      status: "ok",
      matchedChunks: 1,
      lowRelevanceTopics: 0,
      steps: ["bm25", "neighbours"]
    })
    expect(warn).not.toHaveBeenCalled()
    const sizes = await Promise.all(
      [5, 20, 40, 500].map(async (questionCount) => (await pdf("xilofon", { questionCount })).summary.chunks)
    )
    expect(sizes).toEqual([8, 15, 25, 25])
  })

  it("spreads over the document and logs low relevance without the query when nothing matches", async () => {
    seed(pages({ 3: "Latihan ulangan harian semester." }))
    const { curriculumText, summary } = await pdf("xilofon rahasia yang ada di sana")
    expect(pagesOf(curriculumText)).toEqual(range(3, 15, 4))
    expect(summary).toEqual({
      status: "low_relevance",
      chunks: 15,
      matchedChunks: 0,
      topics: 1,
      lowRelevanceTopics: 1,
      chars: curriculumText.length,
      steps: ["bm25", "spread"]
    })
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).toContain("low_relevance")
    expect(JSON.stringify([warn.mock.calls, summary])).not.toContain("xilofon")
    for (const topic of ["?!", "Ulangan harian semester 1"]) {
      expect((await pdf(topic)).curriculumText, topic).toBe(curriculumText)
    }
  })

  it("finds a fact on the last of 240 chunks through bounded, repeatable reads", async () => {
    const fact = "Kristal Velanthor berpendar ketika suhu turun 7 derajat, ditemukan tahun 2187."
    seed([...pages({}, 239, (text) => `Sungai Merapu mengalir melewati desa nelayan. ${text}`), fact])
    const first = await pdf("Kristal Velanthor berpendar")
    expect(first.curriculumText.endsWith(`[hal. 240]\n${fact}`)).toBe(true)
    expect(first.summary.matchedChunks).toBe(1)
    expect(chunkReads().length).toBeGreaterThan(1)
    for (const query of chunkReads()) expect(query).toMatch(/limit \?/i)
    expect(await pdf("Kristal Velanthor berpendar")).toEqual(first)
  })

  it("stops scanning at the chunk cap and says so in the trace", async () => {
    seed([...pages({}, 1299, (text) => `isi ${text}`), "Kristal Velanthor ditemukan tahun 2187."])
    const result = await pdf("Kristal Velanthor")
    expect(result.retrievalTrace).toContain("scan-capped:1200")
    expect(result.summary.steps).toContain("scan-capped")
    expect(result.curriculumText).not.toContain("2187")
  })

  it("refuses another teacher's PDF, a deleted PDF and a missing PDF", async () => {
    seed(pages({ 1: "Fosil rahasia." }, 2), { id: "foreign", userId: "other" })
    seed(pages({ 1: "Fosil rahasia." }, 2))
    app.store.exec("UPDATE pdf_uploads SET deleted_at = 1 WHERE id = 'pdf'")
    for (const pdfUploadId of ["foreign", "pdf", undefined]) {
      expect(await failure(pdfInput("fosil", { pdfUploadId }))).toBe("InsufficientMateriError")
      const combined = await run({ sourceMode: "combine", topics: ["Bab 1: Pecahan"], pdfUploadId })
      expect(combined.curriculumText).not.toContain("rahasia")
    }
    expect((await pdf("fosil", { pdfUploadId: "foreign", userId: "other" })).curriculumText).toContain("rahasia")
  })
})

describe("curriculum retrieval", () => {
  it("sends chosen chapters whole and only relevant passages for custom topics, without the database", async () => {
    const chosen = await run({ topics: ["Bab 2: Bangun"] })
    expect(chosen.curriculumText).toBe(BOOK.slice(BOOK.indexOf("## Bab 2"), BOOK.indexOf("## Bab 3")).trim())
    expect(chosen.retrievalTrace).toEqual(["bab"])

    const custom = await run({ topics: ["Peluang dadu"] })
    expect(custom.curriculumText).toMatch(/## Bab 3: Peluang\n[\s\S]*munculnya angka pada dadu/)
    expect(custom.curriculumText).not.toContain("Pecahan senilai")
    expect(custom.curriculumText.length).toBeLessThan(BOOK.length / 2)
    expect(custom.summary.status).toBe("ok")

    const mixed = await run({ topics: ["Bab 4: Data", "Peluang dadu"] })
    expect(mixed.curriculumText).toMatch(/munculnya angka pada dadu[\s\S]*## Bab 4: Data[\s\S]*Bagian 4\.11\./)
    expect(mixed.curriculumText).not.toContain("Pecahan senilai")
    expect(mixed.summary).toMatchObject({ status: "ok", topics: 2 })
    expect(app.prepared).toEqual([])
  })

  it("falls back to the whole book only when no chapter or topic matches", async () => {
    const none = await run({ topics: ["Xilofon"] })
    expect(none.curriculumText).toBe(BOOK)
    expect(none.summary).toMatchObject({ status: "low_relevance", matchedChunks: 0, steps: ["bm25", "full-corpus"] })
    const mixed = await run({ topics: ["Bab 1: Pecahan", "Xilofon"] })
    expect(mixed.curriculumText).not.toContain("## Bab 2")
    expect(mixed.summary).toMatchObject({ status: "low_relevance", lowRelevanceTopics: 1 })
    expect((await run({ topics: ["Ekosistem"] }, "mock curriculum text")).curriculumText).toBe("mock curriculum text")
  })

  it("does not flag a custom topic that only the combined PDF covers", async () => {
    seed(pages({ 7: "Xilofon dimainkan dengan pemukul." }))
    const { curriculumText, summary } = await run({ sourceMode: "combine", topics: ["Xilofon"], pdfUploadId: "pdf" })
    expect(curriculumText).toContain("Xilofon dimainkan")
    expect(summary).toMatchObject({ status: "ok", lowRelevanceTopics: 0 })
  })
})

it("fails PDF-only retrieval and keeps the textbook in combine mode when chunks cannot be read", async () => {
  app.store.exec("DROP TABLE document_chunks")
  expect(await failure(pdfInput("xilofon rahasia"))).toBe("ApiDatabaseError")
  expect(String(warn.mock.calls[0]?.[0])).toContain("\"status\":\"error\"")
  expect(JSON.stringify(warn.mock.calls)).not.toContain("xilofon")
  warn.mockClear()
  const combined = await run({ sourceMode: "combine", topics: ["Bab 1: Pecahan"], pdfUploadId: "pdf" })
  expect(combined.curriculumText).toContain("Pecahan senilai")
  expect(combined.summary.status).toBe("error")
  expect(warn).toHaveBeenCalledOnce()
})

it("behaves the same on Node SQLite and D1", async () => {
  const node = createTestApp()
  const contents = pages({ 12: "Peluang dadu.", 44: "Fosil purba." })
  seed(contents)
  seed(contents, {}, node)
  for (
    const input of [
      pdfInput("fosil, dadu"),
      pdfInput("xilofon"),
      { sourceMode: "combine", topics: ["Bab 1: Pecahan", "Peluang dadu"], pdfUploadId: "pdf" } as const
    ]
  ) {
    const onD1 = await run({ ...input, questionCount: 30 })
    expect(onD1.summary.chunks).toBeGreaterThan(15)
    expect(await run({ ...input, questionCount: 30 }, BOOK, node)).toEqual(onD1)
  }
})
