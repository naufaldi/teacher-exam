import Database from "better-sqlite3"
import { Effect, Layer } from "effect"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { CurriculumServiceLive } from "../src/api/services/curriculum-service"
import type { D1Like } from "../src/api/services/d1-client"
import { D1DbLayer } from "../src/api/services/d1-db"
import { ObjectStorage } from "../src/api/services/object-storage"
import { AiGenerationError } from "../src/errors"
import { executeGenerateExam } from "../src/lib/ai-generate"
import { makeFakeQuestionShape } from "../src/lib/ai-generate-mappers"
import { createModelLayersFromResolved } from "../src/lib/effect-ai/layers"
import { indexCorpusSubjectGrade } from "../src/lib/retrieval/index-corpus"
import { type AiService, createAiService } from "../src/services/AiService"

type Scenario =
  | "default-full-corpus"
  | "default-partial"
  | "default-failed"
  | "rag-combine"
  | "rag-combine-large-library"
  | "openai-pdf-retry"

const SCENARIOS: ReadonlyArray<Scenario> = [
  "default-full-corpus",
  "default-partial",
  "default-failed",
  "rag-combine",
  "rag-combine-large-library",
  "openai-pdf-retry"
]
const CONCURRENCY = [1, 4, 8]
const PDF_BYTES = 10 * 1024 * 1024
const TOTAL_SOAL = 20

const migrations = [
  "0000_sqlite_baseline.sql",
  "0001_session_results_unique_student.sql",
  "0002_super_admin.sql",
  "0003_generation_indexes.sql"
]
  .map((file) => new URL("../../../packages/db/src/migrations/" + file, import.meta.url))

interface Counters {
  rowsRead: number
  queries: number
  storageBytes: number
  providerBytes: number
  providerCalls: number
  promptChars: number
}

function store(counters: Counters) {
  const db = new Database(":memory:")
  for (const url of migrations) {
    try {
      db.exec(readFileSync(url, "utf8").replaceAll("--> statement-breakpoint", ""))
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error
    }
  }
  db.exec(
    "INSERT INTO user (id,name,email,username) VALUES ('teacher','Synthetic','synthetic@example.invalid','synthetic')"
  )
  const count = <T>(rows: Array<T>): Array<T> => {
    counters.queries += 1
    if (Array.isArray(rows)) counters.rowsRead += rows.length
    return rows
  }
  const binding = {
    prepare(query: string) {
      const statement = db.prepare(query)
      function bind(...params: Array<unknown>) {
        return {
          run: async () => statement.run(...params),
          all: async () => ({
            results: count(statement.reader ? statement.all(...params) : [statement.run(...params)])
          }),
          raw: async () => {
            if (statement.reader) return count(statement.raw().all(...params))
            statement.run(...params)
            return []
          },
          execute: () => statement.run(...params)
        }
      }
      return { ...bind(), bind }
    },
    batch: async (queries: Array<{ execute: () => unknown }>) =>
      db.transaction(() => queries.map((query) => query.execute()))()
  }
  return { db, binding: binding as unknown as D1Like }
}

function questionsJson(valid: number): string {
  return JSON.stringify(
    Array.from(
      { length: TOTAL_SOAL },
      (_, i) => i < valid ? makeFakeQuestionShape(i + 1) : { ...makeFakeQuestionShape(i + 1), correct_answer: "z" }
    )
  )
}

function fakeAi(scenario: Scenario, counters: Counters): AiService {
  const generateRaw: AiService["generateRaw"] = (input) =>
    Effect.suspend(() => {
      counters.providerCalls += 1
      counters.promptChars += input.system.length + input.user.length
      if (scenario === "default-failed") {
        return Effect.fail(new AiGenerationError({ cause: "synthetic provider failure" }))
      }
      return Effect.succeed(questionsJson(scenario === "default-partial" ? TOTAL_SOAL - 1 : TOTAL_SOAL))
    })
  return { generateRaw } as unknown as AiService
}

function openAiService(counters: Counters): AiService {
  let call = 0
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    call += 1
    counters.providerCalls += 1
    const body = typeof init?.body === "string" ? init.body : ""
    counters.providerBytes += Buffer.byteLength(body)
    const text = call <= 2
      ? "not json"
      : JSON.stringify(
        call % 2 === 1 ? { questions: JSON.parse(questionsJson(TOTAL_SOAL)) } : JSON.parse(questionsJson(TOTAL_SOAL))
      )
    return new Response(
      JSON.stringify({
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text }] }],
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )
  }) as typeof fetch
  const layers = createModelLayersFromResolved({
    provider: "openai",
    apiKey: "synthetic",
    model: "synthetic-model",
    pdfModel: "synthetic-model",
    discussionModel: "synthetic-model",
    maxTokens: 1000,
    discussionMaxTokens: 1000,
    validationMaxTokens: 1000
  })
  return createAiService({ layers, provider: "openai", model: "synthetic-model" })
}

function seedPdf(db: Database.Database, id: string) {
  db.prepare("INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status) VALUES (?,?,?,?,?,'ready')")
    .run(id, "teacher", "materi.pdf", PDF_BYTES, "synthetic/" + id)
  const insert = db.prepare(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata,embedding) VALUES (?,?,?,?,?,?)"
  )
  for (let i = 0; i < 120; i++) {
    const content = "Materi guru halaman " + i + " tentang pecahan, desimal dan persen. Contoh soal latihan."
    const vector = Array.from({ length: 256 }, (_, k) => ((i * 7 + k) % 13) / 13)
    insert.run(id + ":" + i, id, "teacher_pdf", content, JSON.stringify({ page: i + 1 }), JSON.stringify(vector))
  }
}

async function runChild(scenario: Scenario, concurrency: number) {
  const counters: Counters = {
    rowsRead: 0,
    queries: 0,
    storageBytes: 0,
    providerBytes: 0,
    providerCalls: 0,
    promptChars: 0
  }
  const { binding, db } = store(counters)
  const pdf = Buffer.alloc(PDF_BYTES, 1)
  pdf.write("%PDF-1.7\n", 0)
  const storage = Layer.succeed(ObjectStorage, {
    getObject: () =>
      Effect.sync(() => {
        counters.storageBytes += pdf.length
        return Buffer.from(pdf)
      }),
    requireObject: () => Effect.void,
    putObject: () => Effect.void,
    deleteObject: () => Effect.void
  })
  const layer = Layer.mergeAll(D1DbLayer(binding), CurriculumServiceLive, storage)
  const pdfIds = Array.from({ length: concurrency }, (_, i) => "00000000-0000-4000-8000-00000000000" + i)
  for (const id of pdfIds) seedPdf(db, id)
  if (scenario === "rag-combine-large-library") {
    for (let doc = 0; doc < 200; doc++) seedPdf(db, "library-" + doc)
  }
  if (scenario === "rag-combine" || scenario === "rag-combine-large-library") {
    process.env["USE_RAG"] = "1"
    const markdown = readFileSync(new URL("../src/curriculum/md/matematika-kelas-5.md", import.meta.url), "utf8")
    await Effect.runPromise(indexCorpusSubjectGrade("matematika", 5, markdown).pipe(Effect.provide(layer)))
  }
  const ai = scenario === "openai-pdf-retry" ? openAiService(counters) : fakeAi(scenario, counters)
  const inputFor = (i: number) => {
    const pdfUploadId = pdfIds[i] as never
    if (scenario === "rag-combine" || scenario === "rag-combine-large-library") {
      return {
        sourceMode: "combine",
        subject: "matematika",
        grade: 5,
        difficulty: "sedang",
        topics: ["Pecahan dan desimal"],
        reviewMode: "fast",
        totalSoal: TOTAL_SOAL,
        pdfUploadId
      } as const
    }
    if (scenario === "openai-pdf-retry") {
      return {
        sourceMode: "pdf_guru",
        subjectLabel: "Matematika",
        grade: 5,
        difficulty: "sedang",
        topics: ["Pecahan"],
        freeTopic: "pecahan desimal persen",
        reviewMode: "fast",
        totalSoal: TOTAL_SOAL,
        pdfUploadId,
        includePdfImages: true
      } as const
    }
    return {
      sourceMode: "default",
      subject: "matematika",
      grade: 4,
      difficulty: "sedang",
      topics: ["Operasi hitung dan pengukuran"],
      reviewMode: "fast",
      totalSoal: TOTAL_SOAL
    } as const
  }
  counters.rowsRead = 0
  counters.queries = 0
  global.gc?.()
  const rssBeforeMb = Math.round(process.memoryUsage().rss / 1024 / 1024)
  const cpu0 = process.cpuUsage()
  const t0 = performance.now()
  const latencies: Array<number> = []
  const outcomes: Array<string> = []
  await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const start = performance.now()
      const result = await Effect.runPromise(
        executeGenerateExam("teacher", inputFor(i) as never, ai).pipe(Effect.either, Effect.provide(layer))
      )
      latencies.push(performance.now() - start)
      outcomes.push(result._tag === "Right" ? result.right._tag : "error")
    })
  )
  const wallMs = performance.now() - t0
  const cpu = process.cpuUsage(cpu0)
  return {
    scenario,
    concurrency,
    outcomes: [...new Set(outcomes)].join(","),
    wallMs: Math.round(wallMs),
    p50Ms: Math.round([...latencies].sort((a, b) => a - b)[Math.floor(latencies.length / 2)] ?? 0),
    cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    rssBeforeMb,
    peakRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
    queries: counters.queries,
    rowsRead: counters.rowsRead,
    storageMb: +(counters.storageBytes / 1024 / 1024).toFixed(1),
    providerCalls: counters.providerCalls,
    providerMb: +(counters.providerBytes / 1024 / 1024).toFixed(1),
    estInputTokensPerCall: counters.promptChars > 0 && counters.providerCalls > 0
      ? Math.round(counters.promptChars / counters.providerCalls / 4)
      : null
  }
}

const args = process.argv.slice(2)
if (args[0] === "--child") {
  process.env["AI_LOG"] = "0"
  const result = await runChild(args[1] as Scenario, Number(args[2]))
  process.stdout.write(JSON.stringify(result) + "\n")
} else {
  const self = fileURLToPath(import.meta.url)
  const rows = []
  for (const scenario of SCENARIOS) {
    for (const concurrency of CONCURRENCY) {
      const child = spawnSync(process.execPath, [
        "--expose-gc",
        "--import",
        "tsx/esm",
        self,
        "--child",
        scenario,
        String(concurrency)
      ], {
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "production", AI_LOG: "0" }
      })
      const line = child.stdout.trim().split("\n").at(-1) ?? ""
      if (child.status !== 0 || !line.startsWith("{")) {
        process.stderr.write(child.stderr)
        throw new Error("bench child failed: " + scenario + " x" + concurrency)
      }
      rows.push(JSON.parse(line))
    }
  }
  console.table(rows)
  if (args.includes("--json")) process.stdout.write(JSON.stringify(rows) + "\n")
}
