import { Effect } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { agenticSearch } from "../agentic-search"
import { embedText } from "../embed"
import { rankDocumentChunks } from "../search-chunks"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const FACT = "Kristal Velanthor berpendar ketika suhu turun 7 derajat, ditemukan tahun 2187."
const FILLER = "Sungai Merapu mengalir melewati desa nelayan dan dermaga kayu. ".repeat(20)

let fixture: SqliteD1Fixture
beforeEach(() => {
  fixture = makeSqliteD1Fixture()
})
afterEach(() => fixture.close())

function seedUpload(docId: string, owner: string, chunks: ReadonlyArray<{ page: number; content: string }>) {
  fixture.store.prepare(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,?,?,?,?,'ready')"
  ).run(docId, owner, "materi.pdf", 1000, `synthetic/${docId}.pdf`)
  const insert = fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES (?,?,?,?,?,?)"
  )
  chunks.forEach((chunk, index) => {
    insert.run(
      `${docId}-${String(index).padStart(4, "0")}`,
      docId,
      "teacher_pdf",
      chunk.content,
      JSON.stringify({ page: chunk.page }),
      JSON.stringify(embedText(chunk.content))
    )
  })
}

function sixtyPages(factPage: number) {
  return Array.from({ length: 240 }, (_, index) => {
    const page = Math.floor(index / 4) + 1
    const last = index % 4 === 3
    return { page, content: page === factPage && last ? FACT : `${FILLER} hal ${page}.${index % 4}` }
  })
}

function search(ownerUserId: string, docId = "pdf-sixty") {
  return Effect.runPromise(
    agenticSearch({ query: "Kristal Velanthor berpendar", docIds: [docId], source: "teacher_pdf", ownerUserId })
      .pipe(Effect.provide(fixture.layer))
  )
}

it("ranks the 240th chunk on page 60 of a dense PDF first", async () => {
  seedUpload("pdf-sixty", "teacher", sixtyPages(60))
  const ranked = await Effect.runPromise(
    rankDocumentChunks(
      { docIds: ["pdf-sixty"], source: "teacher_pdf", ownerUserId: "teacher" },
      ["Kristal Velanthor berpendar"]
    ).pipe(Effect.provide(fixture.layer))
  )
  expect(ranked.perQuery[0]?.[0]?.content).toBe(FACT)
  const result = await search("teacher")
  expect(result.material.endsWith(`[hal. 60]\n${FACT}`)).toBe(true)
})

it("returns the same material on repeated runs", async () => {
  seedUpload("pdf-sixty", "teacher", sixtyPages(60))
  const first = await search("teacher")
  const second = await search("teacher")
  expect(second).toEqual(first)
})

it("reads chunks in bounded pages instead of one unbounded query", async () => {
  seedUpload("pdf-sixty", "teacher", sixtyPages(60))
  await search("teacher")
  const reads = fixture.prepared.filter((query) => /from "document_chunks"/i.test(query) && /^select/i.test(query))
  expect(reads.length).toBeGreaterThan(1)
  for (const query of reads) expect(query).toMatch(/limit \?/i)
})

it("never returns another teacher's chunks for a document id it does not own", async () => {
  seedUpload("pdf-other", "other", [{ page: 1, content: FACT }])
  const result = await search("teacher", "pdf-other")
  expect(result.material).toBe("")
})

it("ignores a soft-deleted upload's leftover chunks", async () => {
  seedUpload("pdf-gone", "teacher", [{ page: 1, content: FACT }])
  fixture.store.prepare("UPDATE pdf_uploads SET deleted_at = 1 WHERE id = 'pdf-gone'").run()
  const result = await search("teacher", "pdf-gone")
  expect(result.material).toBe("")
})

it("stops scanning at the chunk cap and says so in the trace", async () => {
  const many = Array.from(
    { length: 1300 },
    (_, index) => ({ page: 1, content: index === 1299 ? FACT : `isi ${index}` })
  )
  seedUpload("pdf-huge", "teacher", many)
  const result = await search("teacher", "pdf-huge")
  expect(result.trace).toContain("scan-capped:1200")
  expect(result.material).not.toContain("2187")
})
