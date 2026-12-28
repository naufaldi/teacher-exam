import Database from "better-sqlite3"
import { Effect } from "effect"
import { readFileSync } from "node:fs"
import { afterEach, expect, it, vi } from "vitest"
import { D1DbLayer } from "../../../api/services/d1-db"
import { agenticSearch } from "../agentic-search"
import { embedText } from "../embed"

vi.mock("@teacher-exam/db", async () => import("@teacher-exam/db/schema"))

const migration = readFileSync(
  new URL("../../../../../../packages/db/src/migrations/0000_sqlite_baseline.sql", import.meta.url),
  "utf8"
)
const stores: Array<Database.Database> = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})

function fixture() {
  const store = new Database(":memory:")
  stores.push(store)
  store.exec(migration)
  const chunkReads: Array<string> = []
  const binding = {
    prepare(query: string) {
      if (/from "document_chunks"/i.test(query) && /^select/i.test(query)) chunkReads.push(query)
      const statement = store.prepare(query)
      function bind(...params: Array<unknown>) {
        return {
          run: async () => statement.run(...params),
          all: async () => ({ results: statement.reader ? statement.all(...params) : [statement.run(...params)] }),
          raw: async () => (statement.reader ? statement.raw().all(...params) : []),
          execute: () => statement.run(...params)
        }
      }
      return { ...bind(), bind }
    },
    batch: async (queries: Array<{ execute: () => unknown }>) =>
      store.transaction(() => queries.map((query) => query.execute()))()
  }
  return { store, chunkReads, layer: D1DbLayer(binding) }
}

function seed(store: Database.Database, topics: ReadonlyArray<string>) {
  store.exec("INSERT INTO user (id,name,email,username) VALUES ('teacher','Test','synthetic@example.invalid','test')")
  store.exec(
    "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES ('pdf-1','teacher','a.pdf',1,'k1','ready'),('pdf-2','teacher','b.pdf',1,'k2','ready')"
  )
  const insert = store.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES (?,?,?,?,?,?)"
  )
  topics.forEach((content, index) => {
    insert.run("chunk-" + index, "pdf-1", "teacher_pdf", content, "{}", JSON.stringify(embedText(content)))
  })
  insert.run("other-doc", "pdf-2", "teacher_pdf", "pecahan pecahan pecahan", "{}", null)
}

it("reads the teacher PDF chunks once while ranking all three search steps", async () => {
  const { chunkReads, layer, store } = fixture()
  seed(store, [
    "pecahan senilai",
    "penjelasan materi pecahan",
    "contoh soal latihan pecahan",
    "bangun datar persegi",
    "jam dan waktu"
  ])

  const result = await Effect.runPromise(
    agenticSearch({ query: "pecahan", docIds: ["pdf-1"], source: "teacher_pdf", ownerUserId: "teacher" }).pipe(
      Effect.provide(layer)
    )
  )

  expect(result.trace).toEqual([
    "step1:pecahan:5",
    "step2:pecahan penjelasan materi:5",
    "step3:pecahan contoh soal latihan:5"
  ])
  expect(result.material.split("\n\n").sort()).toEqual([
    "bangun datar persegi",
    "contoh soal latihan pecahan",
    "jam dan waktu",
    "pecahan senilai",
    "penjelasan materi pecahan"
  ])
  expect(result.material.split("\n\n")[0]).toBe("pecahan senilai")
  expect(result.material).not.toContain("pecahan pecahan pecahan")
  expect(chunkReads).toHaveLength(1)
})

it("stops after the first step once enough material is collected, with one read", async () => {
  const { chunkReads, layer, store } = fixture()
  seed(store, Array.from({ length: 20 }, (_, index) => "pecahan bagian " + index + " " + "isi materi ".repeat(30)))

  const result = await Effect.runPromise(
    agenticSearch({ query: "pecahan", docIds: ["pdf-1"], source: "teacher_pdf", ownerUserId: "teacher" }).pipe(
      Effect.provide(layer)
    )
  )

  expect(result.trace).toEqual(["step1:pecahan:15"])
  expect(result.material.split("\n\n")).toHaveLength(15)
  expect(chunkReads).toHaveLength(1)
})
