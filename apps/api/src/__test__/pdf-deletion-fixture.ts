import type { SqlClient } from "@effect/sql/SqlClient"
import Database from "better-sqlite3"
import { Effect, Either, Layer, Logger, ManagedRuntime } from "effect"
import { readdirSync, readFileSync } from "node:fs"
import { vi } from "vitest"
import { AdminManageService, AdminManageServiceLive } from "../api/services/admin-manage-service"
import { AdminService, AdminServiceLive } from "../api/services/admin-service"
import { CurriculumService } from "../api/services/curriculum-service"
import { D1DbLayer } from "../api/services/d1-db"
import { type DbClient, DbLayer } from "../api/services/db"
import { ObjectStorage, ObjectStorageError } from "../api/services/object-storage"
import { startBackgroundWorkers } from "../jobs/poll-workers"
import { deleteTeacher } from "../lib/pdf-deletion"
import { createPdfUpload, getPdfUploadDetail, softDeletePdfUpload } from "../lib/pdf-upload-service"
import { buildHttpApiTestApp } from "../routes/__test__/http-api-setup"
import type { AiService } from "../services/AiService"

const migrationsDir = new URL("../../../../packages/db/src/migrations/", import.meta.url)
const samplePdf = readFileSync(new URL("./fixtures/sample-worksheet.pdf", import.meta.url))

function d1Binding(store: Database.Database, faults: { readonly loseBatchReply: boolean }) {
  return {
    prepare(query: string) {
      const statement = store.prepare(query)
      function bind(...params: Array<unknown>) {
        return {
          run: async () => statement.run(...params),
          all: async () => ({ results: statement.reader ? statement.all(...params) : [statement.run(...params)] }),
          raw: async () => {
            if (statement.reader) return statement.raw().all(...params)
            statement.run(...params)
            return []
          },
          execute: () => statement.reader ? { results: statement.all(...params) } : statement.run(...params)
        }
      }
      return { ...bind(), bind }
    },
    batch: async (queries: Array<{ execute: () => unknown }>) => {
      const results = store.transaction(() => queries.map((query) => query.execute()))()
      if (faults.loseBatchReply) throw new Error("synthetic lost reply after commit")
      return results
    }
  }
}

/** Two teachers and one super admin on a real SQLite file, reached as Node SQLite or through the D1 client. */
export function deletionFixture(adapter: "Node SQLite" | "D1", filename: string) {
  vi.stubEnv("DATABASE_URL", filename)
  const store = new Database(filename)
  store.transaction(() => {
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      store.exec(readFileSync(new URL(file, migrationsDir), "utf8"))
    }
  })()
  store.exec(`INSERT INTO user (id,name,email,username,role) VALUES
    ('guru-a','A','a@example.invalid','a','teacher'),
    ('guru-b','B','b@example.invalid','b','teacher'),
    ('owner','Admin','owner@example.invalid','owner','super_admin')`)

  const objects = new Map<string, Buffer>()
  const storage = {
    failing: false,
    crashing: false,
    reads: 0,
    onRead: undefined as (() => Promise<unknown>) | undefined,
    beforeWrite: undefined as (() => Promise<unknown>) | undefined,
    afterDelete: undefined as ((key: string) => Promise<unknown>) | undefined,
    onWrite: undefined as (() => Promise<unknown>) | undefined
  }
  const faults = { loseBatchReply: false }
  const logs: Array<string> = []
  let active = 0
  const database = ManagedRuntime.make(adapter === "D1" ? D1DbLayer(d1Binding(store, faults)) : DbLayer)
  const dbLayer = Layer.unwrapEffect(
    Effect.promise(() => database.runPromise(Effect.context<DbClient | SqlClient>())).pipe(
      Effect.map((context) => Layer.succeedContext(context))
    )
  )
  const layer = Layer.mergeAll(
    dbLayer,
    Layer.succeed(ObjectStorage, {
      putObject: (key, data) =>
        Effect.promise(async () => {
          await storage.beforeWrite?.()
          objects.set(key, data)
          await storage.onWrite?.()
        }),
      getObject: (key) =>
        Effect.promise(async () => {
          storage.reads += 1
          const bytes = objects.get(key) ?? samplePdf
          await storage.onRead?.()
          return bytes
        }),
      requireObject: () => Effect.void,
      deleteObject: (key) =>
        Effect.suspend(() => {
          if (storage.crashing) return Effect.die("synthetic crash")
          if (storage.failing) return Effect.fail(new ObjectStorageError({ message: `Failed to delete ${key}` }))
          objects.delete(key)
          return Effect.promise(async () => void await storage.afterDelete?.(key))
        })
    }),
    Layer.succeed(CurriculumService, {
      getText: () => Effect.succeed(""),
      listBabTopics: () => Effect.succeed([]),
      resetCache: () => Effect.void
    }),
    Logger.replace(Logger.defaultLogger, Logger.map(Logger.stringLogger, (line) => void logs.push(line)))
  )
  const workerLayer = Layer.merge(
    layer,
    Layer.scopedDiscard(
      Effect.acquireRelease(Effect.sync(() => void (active += 1)), () => Effect.sync(() => void (active -= 1)))
    )
  )

  const outcome = async <A, E extends { readonly _tag: string }>(
    effect: Effect.Effect<A, E, Layer.Layer.Success<typeof layer>>
  ): Promise<string> => {
    const result = await Effect.runPromise(Effect.either(effect).pipe(Effect.provide(layer)))
    return Either.isRight(result) ? "ok" : result.left._tag
  }

  return {
    /** Runs the account delete itself, as if the role changed after the handler's own check. */
    async deletesAccountPastRoleCheck(userId: string) {
      return Effect.runPromise(deleteTeacher(userId).pipe(Effect.provide(layer)))
    },
    store,
    storage,
    faults,
    logs,
    async close() {
      await database.dispose()
      store.close()
    },
    files: () => [...objects.keys()].sort(),
    addPdf(userId: string, id: string, text: string) {
      const key = `documents/${userId}/${id}/original.pdf`
      objects.set(key, samplePdf)
      store.prepare(
        "INSERT INTO pdf_uploads (id,user_id,file_name,file_size,storage_key,status,extracted_text) VALUES (?,?,?,10,?,'ready',?)"
      ).run(id, userId, `materi-${id}.pdf`, key, text)
      store.prepare(
        "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'teacher_pdf',?,'{}')"
      ).run(`chunk-${id}`, id, text)
    },
    queueIngest(id: string) {
      store.prepare("INSERT INTO ingest_jobs (id,pdf_upload_id,status) VALUES (?,?,'queued')").run(`ingest-${id}`, id)
    },
    contentOf(...ids: Array<string>) {
      const marks = ids.map(() => "?").join(",")
      return {
        uploads: store.prepare(`SELECT id, extracted_text FROM pdf_uploads WHERE id IN (${marks}) ORDER BY id`)
          .all(...ids) as Array<{ id: string; extracted_text: string | null }>,
        chunks: store.prepare(`SELECT doc_id, content FROM document_chunks WHERE doc_id IN (${marks}) ORDER BY id`)
          .all(...ids)
      }
    },
    makeRetriesDue() {
      if (store.prepare("SELECT 1 FROM sqlite_master WHERE name = 'file_deletions'").get()) {
        store.exec("UPDATE file_deletions SET next_attempt_at = 0")
      }
    },
    pendingRemovals: () => (store.prepare("SELECT count(*) AS n FROM file_deletions").get() as { n: number }).n,
    async runWorkers() {
      const stop = startBackgroundWorkers({ layer: workerLayer, aiService: {} as AiService, intervalMs: 3_600_000 })
      let quiet = 0
      while (quiet < 3) {
        await new Promise((resolve) => setTimeout(resolve, 10))
        quiet = active === 0 ? quiet + 1 : 0
      }
      stop()
    },
    teacherDeletesPdf: (userId: string, id: string) => outcome(softDeletePdfUpload(userId, id)),
    teacherReadsPdf: (userId: string, id: string) => outcome(getPdfUploadDetail(userId, id)),
    teacherUploads: (userId: string) =>
      outcome(createPdfUpload(userId, { name: "baru.pdf", type: "application/pdf", content: samplePdf })),
    adminDeletesPdf: (id: string) =>
      outcome(
        Effect.flatMap(AdminManageService, (admin) => admin.deleteMaterial("owner", id, `materi-${id}.pdf`)).pipe(
          Effect.provide(AdminManageServiceLive)
        )
      ),
    adminDeletesUser: (id: string) =>
      outcome(
        Effect.flatMap(AdminService, (admin) => admin.deleteUser("owner", id, `${id.slice(-1)}@example.invalid`)).pipe(
          Effect.provide(AdminServiceLive)
        )
      ),
    async teacherDeletesAccount(userId: string) {
      const app = buildHttpApiTestApp({ userId, dbLayer })
      try {
        const response = await app.request("/api/account", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirm: "HAPUS" })
        })
        return response.status === 200 ? "ok" : `HTTP ${response.status}`
      } finally {
        await app.dispose()
      }
    }
  }
}

export type DeletionFixture = ReturnType<typeof deletionFixture>
