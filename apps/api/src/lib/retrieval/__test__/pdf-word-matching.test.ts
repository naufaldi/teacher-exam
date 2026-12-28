import { Effect } from "effect"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeSqliteD1Fixture, type SqliteD1Fixture } from "../../../__test__/sqlite-d1-fixture"
import { agenticSearch } from "../agentic-search"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const FILLER = "Diskusikan jawaban di dalam kelompok dan tuliskan di buku tugas dengan rapi dan benar. ".repeat(12)

let fixture: SqliteD1Fixture
beforeEach(() => {
  fixture = makeSqliteD1Fixture()
  fixture.store.exec(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES ('pdf','teacher','m.pdf',1,'k','ready')"
  )
})
afterEach(() => fixture.close())

function seed(passages: Readonly<Record<number, string>>, count = 60) {
  const insert = fixture.store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES (?,'pdf','teacher_pdf',?,?,'[]')"
  )
  for (let page = 1; page <= count; page++) {
    insert.run(`chunk-${count - page}`, `${FILLER}${passages[page] ?? ""}`, JSON.stringify({ page }))
  }
}

async function pagesFor(query: string) {
  const { material } = await Effect.runPromise(
    agenticSearch({ query, docIds: ["pdf"], source: "teacher_pdf", ownerUserId: "teacher" }).pipe(
      Effect.provide(fixture.layer)
    )
  )
  return [...material.matchAll(/\[hal\. (\d+)\]/g)].map((match) => Number(match[1]))
}

it("finds the page when the teacher types another form of the word", async () => {
  seed({ 47: "Air laut menguap karena panas matahari." })
  expect((await pagesFor("penguapan"))[0]).toBe(47)
})

it("lets the topic word outweigh common words that fill other pages", async () => {
  seed({})
  fixture.store.prepare("UPDATE document_chunks SET content = ? WHERE id = 'chunk-13'").run(
    `Fosil ditemukan pada batuan Sangiran. ${"Lapisan sedimen menyimpan sisa makhluk purba. ".repeat(20)}`
  )
  expect((await pagesFor("fosil di dalam buku dan tugas"))[0]).toBe(47)
})

it("fills the remaining places in page order when few or no pages match", async () => {
  seed({ 47: "Fosil ditemukan di Sangiran." })
  const firstPages = Array.from({ length: 15 }, (_, index) => index + 1)
  expect(await pagesFor("fosil")).toEqual([47, ...firstPages.slice(0, 14)])
  expect(await pagesFor("xilofon")).toEqual(firstPages)
  expect(await pagesFor("?!")).toEqual(firstPages)
})
