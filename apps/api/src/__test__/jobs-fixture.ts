import { Effect, Either, Layer, Logger, ManagedRuntime } from "effect"
import { readFileSync } from "node:fs"
import { PDFDocument } from "pdf-lib"
import { onTestFinished } from "vitest"
import { CurriculumReadError, CurriculumService } from "../api/services/curriculum-service"
import { DbClient } from "../api/services/db"
import { ObjectStorage, ObjectStorageError } from "../api/services/object-storage"
import { startBackgroundWorkers } from "../jobs/poll-workers"
import { fakeAi } from "./fake-exam-ai"
import type { TestApp } from "./sqlite-test-app"

export const samplePdf = readFileSync(new URL("./fixtures/sample-worksheet.pdf", import.meta.url))

/** Builds a PDF with one page per entry; an empty entry leaves the page blank. */
export async function pdfWithPages(pages: ReadonlyArray<string>): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (const text of pages) {
    const page = doc.addPage()
    if (text) page.drawText(text)
  }
  return Buffer.from(await doc.save())
}

type Hook = ((key: string) => Promise<unknown>) | undefined

/** Adds in-memory object storage with fault hooks, a curriculum stub and captured logs to a test app. */
export function withJobServices(app: TestApp) {
  const objects = new Map<string, Buffer>()
  const logs: Array<string> = []
  const storage = {
    objects,
    failing: false,
    crashing: false,
    curriculumFails: false,
    reads: 0,
    onRead: undefined as Hook,
    beforeWrite: undefined as Hook,
    onWrite: undefined as Hook,
    afterDelete: undefined as Hook
  }
  const database = ManagedRuntime.make(app.dbLayer)
  onTestFinished(() => database.dispose())
  const layer = Layer.mergeAll(
    Layer.unwrapEffect(
      Effect.promise(() => database.runtime()).pipe(
        Effect.map(({ context }) => Layer.succeedContext(context))
      )
    ),
    Layer.succeed(ObjectStorage, {
      putObject: (key, data) =>
        Effect.promise(async () => {
          await storage.beforeWrite?.(key)
          objects.set(key, data)
          await storage.onWrite?.(key)
        }),
      getObject: (key) =>
        Effect.promise(async () => {
          storage.reads += 1
          const bytes = objects.get(key) ?? samplePdf
          await storage.onRead?.(key)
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
      getText: () =>
        storage.curriculumFails
          ? Effect.fail(new CurriculumReadError({ cause: "synthetic missing corpus" }))
          : Effect.succeed("Teks Narasi"),
      listBabTopics: () => Effect.succeed([]),
      resetCache: () => Effect.void
    }),
    Logger.replace(Logger.defaultLogger, Logger.map(Logger.stringLogger, (line) => void logs.push(line)))
  )
  type Services = Layer.Layer.Success<typeof layer>
  const exec = <A, E>(effect: Effect.Effect<A, E, Services>) => Effect.runPromise(Effect.provide(effect, layer))

  return {
    ...app,
    storage,
    logs,
    layer,
    exec,
    outcome: async <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E, Services>) =>
      Either.match(await exec(Effect.either(effect)), { onLeft: (e) => e._tag, onRight: () => "ok" }),
    queueIngest(bytes: Buffer = samplePdf, status = "queued", startedAt: number | null = null) {
      const { id, storageKey } = app.seed.pdfUpload({ id: "pdf", status: "uploaded" })
      objects.set(storageKey, bytes)
      app.store.prepare("INSERT INTO ingest_jobs (id,pdf_upload_id,status,started_at) VALUES ('ingest',?,?,?)")
        .run(id, status, startedAt)
    },
    /** Runs one tick of the background workers and waits until it settles. */
    async runWorkers() {
      let active = 0
      const track = Layer.scopedDiscard(
        Effect.acquireRelease(Effect.sync(() => void (active += 1)), () => Effect.sync(() => void (active -= 1)))
      )
      const stop = startBackgroundWorkers({
        layer: Layer.merge(layer, track),
        aiService: fakeAi(),
        intervalMs: 3_600_000
      })
      for (let quiet = 0; quiet < 3; quiet = active === 0 ? quiet + 1 : 0) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      stop()
    }
  }
}

/** Gives the app's D1 binding hooks around reads and batches, and lets batches return rows like real D1. */
export async function interceptD1(
  app: TestApp,
  hooks: { afterRead?: (query: string) => void; loseBatchReply?: boolean } = {}
) {
  const d1 = (await app.run(DbClient)).d1!
  const prepare = d1.prepare.bind(d1)
  const batch = d1.batch!.bind(d1)
  const queries = new WeakMap<object, () => unknown>()
  d1.prepare = (query) => {
    const statement = prepare(query)
    const wrap = (params: Array<unknown>) => {
      const bound = statement.bind(...params)
      const wrapped = {
        ...bound,
        raw: async () => {
          const rows = await bound.raw()
          hooks.afterRead?.(query)
          return rows
        }
      }
      queries.set(wrapped, () => {
        const prepared = app.store.prepare(query)
        return prepared.reader ? { results: prepared.all(...params) } : prepared.run(...params)
      })
      return wrapped
    }
    return { ...wrap([]), bind: (...params) => wrap(params) }
  }
  d1.batch = async (statements) => {
    const results = await batch(statements.map((s) => ({ ...s, execute: queries.get(s)! })))
    if (hooks.loseBatchReply) throw new Error("synthetic lost reply after commit")
    return results
  }
  return hooks
}
