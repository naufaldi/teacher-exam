import Database from "better-sqlite3"
import { Effect, Either, Layer } from "effect"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { TestCurriculumLayer } from "../../../api/services/curriculum-service"
import { DbLayer } from "../../../api/services/db"
import { agenticSearch } from "../agentic-search"
import { resolveRetrievalContext } from "../retrieval-service"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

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

let fixture: SqliteD1Fixture
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function seed(store: Database.Database, contents: ReadonlyArray<string>) {
  store.exec(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES ('pdf','teacher','m.pdf',1,'k','ready')"
  )
  const insert = store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,'pdf','teacher_pdf',?,?)"
  )
  contents.forEach((content, i) => insert.run(`c${i}`, paragraph(content), JSON.stringify({ page: i + 1 })))
}

const fillerPages = (facts: Readonly<Record<number, string>> = {}, count = 60) =>
  Array.from({ length: count }, (_, i) => facts[i + 1] ?? `Halaman ${i + 1}.`)

type Input = Parameters<typeof resolveRetrievalContext>[0]

function run(input: Partial<Input>, layer: typeof fixture.layer | typeof DbLayer = fixture.layer, book = BOOK) {
  return Effect.runPromise(
    resolveRetrievalContext({
      userId: "teacher",
      sourceMode: "default",
      subject: "matematika",
      grade: 5,
      topics: [],
      ...input
    }).pipe(Effect.either, Effect.provide(Layer.merge(layer, TestCurriculumLayer(book))))
  )
}

async function resolve(input: Partial<Input>) {
  const result = await run(input)
  if (Either.isLeft(result)) throw result.left
  return result.right
}

const pdf = (freeTopic: string, extra: Partial<Input> = {}) =>
  resolve({ sourceMode: "pdf_guru", topics: [freeTopic], freeTopic, pdfUploadId: "pdf", ...extra })

const pagesOf = (text: string) => [...text.matchAll(/\[hal\. (\d+)\]/g)].map((match) => Number(match[1]))

describe("PDF retrieval", () => {
  const crowded = fillerPages({
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, "Fotosintesis klorofil fotosintesis."])),
    50: "Gunung berapi meletus."
  })

  it("reserves places for every topic", async () => {
    seed(fixture.store, crowded)
    const result = await resolve({
      sourceMode: "pdf_guru",
      topics: ["fotosintesis klorofil", "gunung"],
      pdfUploadId: "pdf"
    })
    expect(pagesOf(result.curriculumText)).toContain(50)
    expect(result.summary.topics).toBe(2)
  })

  it("treats a comma-separated free topic as several topics", async () => {
    seed(fixture.store, crowded)
    const result = await pdf("fotosintesis klorofil, gunung")
    expect(pagesOf(result.curriculumText)).toContain(50)
    expect(result.summary.topics).toBe(2)
  })

  it("scales the context with the question count up to a cap", async () => {
    seed(fixture.store, fillerPages())
    const size = async (questionCount: number) => (await pdf("xilofon", { questionCount })).summary.chunks
    expect(await size(5)).toBeLessThan(await size(20))
    expect(await size(20)).toBe(15)
    expect(await size(40)).toBeGreaterThan(15)
    expect(await size(500)).toBe(25)
  })

  it("returns chunks in document order", async () => {
    seed(fixture.store, fillerPages({ 10: "Fosil.", 40: "Fosil dinosaurus fosil." }))
    const pages = pagesOf((await pdf("fosil dinosaurus")).curriculumText)
    expect(pages).toContain(40)
    expect(pages).toEqual([...pages].sort((a, b) => a - b))
  })

  it("spreads across the document and reports low relevance when nothing matches", async () => {
    seed(fixture.store, fillerPages())
    const result = await pdf("xilofon yang ada di sana")
    const pages = pagesOf(result.curriculumText)
    expect(pages[0]).toBeLessThan(10)
    expect(pages.at(-1)).toBeGreaterThan(50)
    expect(result.summary).toMatchObject({
      status: "low_relevance",
      chunks: 15,
      matchedChunks: 0,
      topics: 1,
      lowRelevanceTopics: 1,
      chars: result.curriculumText.length
    })
    expect(result.summary.steps).toContain("spread")
  })

  it("spreads across the document when the topic only names an assessment", async () => {
    seed(fixture.store, fillerPages({ 3: "Latihan ulangan harian semester." }))
    const { summary } = await pdf("Ulangan harian semester 1")
    expect(summary).toMatchObject({ status: "low_relevance", matchedChunks: 0, steps: ["bm25", "spread"] })
  })

  it("reports a matching topic as ok", async () => {
    seed(fixture.store, fillerPages({ 30: "Fosil dinosaurus." }))
    const { summary } = await pdf("fosil dinosaurus")
    expect(summary).toMatchObject({ status: "ok", matchedChunks: 1, lowRelevanceTopics: 0 })
    expect(warn).not.toHaveBeenCalled()
  })

  it("logs low relevance without the query", async () => {
    seed(fixture.store, fillerPages())
    const { summary } = await pdf("xilofon rahasia")
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).toContain("low_relevance")
    expect(JSON.stringify([warn.mock.calls, summary])).not.toContain("xilofon")
  })

  it("fails with a database error when PDF chunks cannot be read", async () => {
    fixture.store.exec("DROP TABLE document_chunks")
    const result = await run({ sourceMode: "pdf_guru", freeTopic: "xilofon rahasia", pdfUploadId: "pdf" })
    expect(Either.isLeft(result) && result.left._tag).toBe("ApiDatabaseError")
    expect(String(warn.mock.calls[0]?.[0])).toContain("\"status\":\"error\"")
    expect(JSON.stringify(warn.mock.calls)).not.toContain("xilofon")
  })

  it("keeps the textbook and reports an error when combined PDF chunks cannot be read", async () => {
    fixture.store.exec("DROP TABLE document_chunks")
    const result = await resolve({ sourceMode: "combine", topics: ["Bab 1: Pecahan"], pdfUploadId: "pdf" })
    expect(result.curriculumText).toContain("Pecahan senilai")
    expect(result.summary.status).toBe("error")
    expect(warn).toHaveBeenCalledOnce()
  })

  it("still accepts a single query through agenticSearch", async () => {
    seed(fixture.store, fillerPages({ 30: "Fosil." }))
    const result = await Effect.runPromise(
      agenticSearch({ query: "fosil", docIds: ["pdf"], source: "teacher_pdf", ownerUserId: "teacher" }).pipe(
        Effect.provide(fixture.layer)
      )
    )
    expect(pagesOf(result.material)).toContain(30)
  })
})

describe("curriculum retrieval", () => {
  it("sends only the relevant part of the book for a custom topic, without the database", async () => {
    const result = await resolve({ topics: ["Peluang dadu"] })
    expect(result.curriculumText).toContain("## Bab 3: Peluang")
    expect(result.curriculumText).toContain("munculnya angka pada dadu")
    expect(result.curriculumText).not.toContain("Pecahan senilai")
    expect(result.curriculumText.length).toBeLessThan(BOOK.length / 2)
    expect(result.summary.status).toBe("ok")
    expect(fixture.prepared).toEqual([])
  })

  it("adds material for a custom topic beside the chosen chapters, in book order", async () => {
    const result = await resolve({ topics: ["Bab 4: Data", "Peluang dadu"] })
    const text = result.curriculumText
    expect(text).toContain("Bagian 4.11.")
    expect(text.indexOf("munculnya angka pada dadu")).toBeGreaterThan(-1)
    expect(text.indexOf("munculnya angka pada dadu")).toBeLessThan(text.indexOf("## Bab 4: Data"))
    expect(text).not.toContain("Pecahan senilai")
    expect(result.summary).toMatchObject({ status: "ok", topics: 2 })
  })

  it("adds nothing for an unmatched custom topic beside a chapter", async () => {
    const result = await resolve({ topics: ["Bab 1: Pecahan", "Xilofon"] })
    expect(result.curriculumText).not.toContain("## Bab 2")
    expect(result.summary).toMatchObject({ status: "low_relevance", lowRelevanceTopics: 1 })
  })

  it("falls back to the whole book when no custom topic matches", async () => {
    const result = await resolve({ topics: ["Xilofon"] })
    expect(result.curriculumText).toBe(BOOK)
    expect(result.summary).toMatchObject({ status: "low_relevance", matchedChunks: 0 })
    expect(result.summary.steps).toContain("full-corpus")
  })

  it("does not flag a custom topic that only the combined PDF covers", async () => {
    seed(fixture.store, fillerPages({ 7: "Xilofon dimainkan dengan pemukul." }))
    const result = await resolve({ sourceMode: "combine", topics: ["Xilofon"], pdfUploadId: "pdf" })
    expect(result.summary).toMatchObject({ status: "ok", lowRelevanceTopics: 0 })
  })

  it("returns a short book unchanged", async () => {
    const result = await run({ topics: ["Ekosistem"] }, fixture.layer, "mock curriculum text")
    expect(Either.isRight(result) && result.right.curriculumText).toBe("mock curriculum text")
  })
})

it("behaves the same on Node SQLite and D1", async () => {
  const directory = mkdtempSync(join(tmpdir(), "retrieval-"))
  const file = join(directory, "test.sqlite")
  const store = new Database(file)
  try {
    const migrations = new URL("../../../../../../packages/db/src/migrations/", import.meta.url)
    for (const name of readdirSync(migrations).filter((entry) => entry.endsWith(".sql")).sort()) {
      store.exec(readFileSync(new URL(name, migrations), "utf8"))
    }
    store.exec("INSERT INTO user (id,name,email,username) VALUES ('teacher','Test','t@example.invalid','test')")
    const contents = fillerPages({ 12: "Peluang dadu.", 44: "Fosil purba." })
    seed(store, contents)
    seed(fixture.store, contents)
    vi.stubEnv("DATABASE_URL", file)
    for (
      const input of [
        { sourceMode: "pdf_guru", freeTopic: "fosil, dadu" },
        { sourceMode: "pdf_guru", freeTopic: "xilofon" },
        { sourceMode: "combine", topics: ["Bab 1: Pecahan", "Peluang dadu"] }
      ] as const
    ) {
      const request = { pdfUploadId: "pdf", questionCount: 30, ...input }
      const onD1 = await run(request)
      expect(Either.isRight(onD1) && onD1.right.summary.chunks).toBeGreaterThan(15)
      expect(await run(request, DbLayer)).toEqual(onD1)
    }
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
