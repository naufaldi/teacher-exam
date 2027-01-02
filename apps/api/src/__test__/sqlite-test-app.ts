import * as SqliteDrizzle from "@effect/sql-drizzle/Sqlite"
import { SqliteClient } from "@effect/sql-sqlite-node"
import type { SqlClient } from "@effect/sql/SqlClient"
import * as schema from "@teacher-exam/db/schema"
import Database from "better-sqlite3"
import type { InferInsertModel, InferSelectModel } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import type { SQLiteTable } from "drizzle-orm/sqlite-core"
import { Effect, Layer } from "effect"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { onTestFinished } from "vitest"
import { buildTestHandler } from "../api/__test__/test-harness"
import { TestAuthServiceLayer } from "../api/services/auth-service"
import { type AppDb, DbClient } from "../api/services/db"
import { makeSqliteD1Fixture } from "./sqlite-d1-fixture"

const migrationsDir = new URL("../../../../packages/db/src/migrations/", import.meta.url)
const HOUR = 3_600_000
let template: Buffer | undefined

function migratedTemplate(): Buffer {
  if (template) return template
  const store = new Database(":memory:")
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    store.exec(readFileSync(new URL(file, migrationsDir), "utf8"))
  }
  store.exec(`INSERT INTO user (id,name,email,username) VALUES
    ('teacher','Test','synthetic@example.invalid','test'), ('other','Other','other@example.invalid','other')`)
  template = store.serialize()
  store.close()
  return template
}

function openDatabase(driver: "node" | "d1") {
  if (driver === "d1") return makeSqliteD1Fixture()
  const dir = mkdtempSync(join(tmpdir(), "teacher-exam-test-"))
  const filename = join(dir, "test.sqlite")
  writeFileSync(filename, migratedTemplate())
  const store = new Database(filename)
  store.pragma("journal_mode = WAL")
  store.pragma("synchronous = OFF")
  const layer = Layer.effect(
    DbClient,
    Effect.map(
      SqliteDrizzle.makeWithConfig({ schema } as unknown as Parameters<typeof SqliteDrizzle.makeWithConfig>[0]),
      (db) => db as unknown as AppDb
    )
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename })), Layer.orDie)
  const close = () => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return {
    store,
    layer,
    close,
    prepared: [] as Array<string>,
    rowsReturned: [] as Array<number>,
    roundTrips: [] as Array<string>
  }
}

export type TestAppOptions = Omit<NonNullable<Parameters<typeof buildTestHandler>[0]>, "userId" | "dbLayer"> & {
  driver?: "node" | "d1"
}
export type TestResponse = { status: number; body: any; headers: Headers }
export type CallOptions = { as?: string | null; headers?: Record<string, string> }

/**
 * Starts the HTTP API on a fresh migrated SQLite database holding the teachers `teacher` and `other`.
 * Requests run as `teacher` unless `as` names another user, or `null` for an anonymous caller.
 * The app is torn down when the current test ends. `driver: "d1"` records queries in `prepared`.
 */
export function createTestApp({ driver = "node", ...options }: TestAppOptions = {}) {
  const { close, layer, prepared, roundTrips, rowsReturned, store } = openDatabase(driver)
  const dbLayer = layer as Layer.Layer<DbClient | SqlClient>
  const db = drizzle(store, { schema })
  let seq = 0
  const next = (prefix: string) => `${prefix}-${++seq}`
  const app = buildTestHandler({
    ...options,
    dbLayer,
    authLayer: options.authLayer ?? TestAuthServiceLayer({
      getSession: (headers) => {
        const id = headers.get("x-test-user")
        return Effect.succeed(id ? { user: { id, email: `${id}@example.invalid` }, session: { id, userId: id } } : null)
      }
    })
  })
  onTestFinished(async () => {
    await app.dispose()
    close()
  })

  const raw = (method: string, path: string, json?: unknown, { as = "teacher", headers }: CallOptions = {}) =>
    app.request(path.startsWith("/api/") ? path : `/api${path}`, {
      method,
      headers: {
        ...(as === null ? {} : { "x-test-user": as }),
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        ...headers
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) })
    })

  const call = async (method: string, path: string, json?: unknown, opts?: CallOptions): Promise<TestResponse> => {
    const response = await raw(method, path, json, opts)
    const text = await response.text()
    const isJson = response.headers.get("content-type")?.includes("json")
    return {
      status: response.status,
      body: text && isJson ? JSON.parse(text) : text || undefined,
      headers: response.headers
    }
  }

  function insert<T extends SQLiteTable>(table: T, values: InferInsertModel<T>): InferSelectModel<T> {
    return db.insert(table).values(values).returning().get() as InferSelectModel<T>
  }

  type Seed<T extends SQLiteTable, Required extends keyof InferInsertModel<T> = never> =
    & Partial<InferInsertModel<T>>
    & Pick<InferInsertModel<T>, Required>

  const seed = {
    user: (values: Seed<typeof schema.user> = {}) => {
      const id = values.id ?? next("user")
      return insert(schema.user, { id, name: id, email: `${id}@example.invalid`, username: id, ...values })
    },
    superAdmin: (id = "admin") => {
      const admin = seed.user({ id, role: "super_admin", emailVerified: true })
      insert(schema.account, { id: next("acc"), accountId: id, providerId: "credential", userId: id, password: "x" })
      return admin
    },
    exam: (values: Seed<typeof schema.exams> = {}) =>
      insert(schema.exams, {
        id: next("exam"),
        userId: "teacher",
        title: "Ujian",
        subject: "matematika",
        grade: 5,
        difficulty: "sedang",
        ...values
      }),
    question: (values: Seed<typeof schema.questions, "examId">) =>
      insert(schema.questions, {
        id: next("q"),
        number: 1,
        text: "2 + 2 = ?",
        optionA: "3",
        optionB: "4",
        optionC: "5",
        optionD: "6",
        correctAnswer: "b",
        status: "accepted",
        ...values
      }),
    questions: (examId: string, count: number, values: Seed<typeof schema.questions> = {}) =>
      Array.from(
        { length: count },
        (_, i) => seed.question({ examId, number: i + 1, text: `Soal ${i + 1}?`, ...values })
      ),
    template: (values: Seed<typeof schema.examTemplates> = {}) =>
      insert(schema.examTemplates, { id: next("tpl"), userId: "teacher", name: "Template", config: {}, ...values }),
    pdfUpload: (values: Seed<typeof schema.pdfUploads> = {}) =>
      insert(schema.pdfUploads, {
        id: next("pdf"),
        userId: "teacher",
        fileName: "materi.pdf",
        fileSize: 10,
        storageKey: next("key"),
        status: "ready",
        ...values
      }),
    job: (values: Seed<typeof schema.generationJobs, "examId">) =>
      insert(schema.generationJobs, { id: next("job"), questionsTarget: 10, ...values }),
    class: (values: Seed<typeof schema.classes> = {}) =>
      insert(schema.classes, { id: next("class"), userId: "teacher", name: "5A", ...values }),
    student: (values: Seed<typeof schema.students, "classId">) =>
      insert(schema.students, { id: next("student"), name: "Budi", ...values }),
    session: (values: Seed<typeof schema.examSessions> = {}) =>
      insert(schema.examSessions, {
        id: next("session"),
        sessionCode: `CODE${String(++seq).padStart(2, "0")}`,
        opensAt: new Date(Date.now() - HOUR),
        closesAt: new Date(Date.now() + HOUR),
        status: "open",
        ...values,
        examId: values.examId ?? seed.exam({ status: "final" }).id,
        classId: values.classId ?? seed.class().id
      }),
    attempt: (values: Seed<typeof schema.sessionStudents, "sessionId">) =>
      insert(schema.sessionStudents, { id: next("attempt"), studentName: "Budi", token: next("token"), ...values }),
    result: (values: Seed<typeof schema.sessionResults, "sessionId" | "examId">) =>
      insert(schema.sessionResults, {
        id: next("result"),
        studentName: "Budi",
        score: 100,
        correctCount: 1,
        totalCount: 1,
        ...values,
        sessionStudentId: values.sessionStudentId ?? seed.attempt({ sessionId: values.sessionId }).id
      })
  }

  return {
    call,
    raw,
    get: (path: string, opts?: CallOptions) => call("GET", path, undefined, opts),
    post: (path: string, json?: unknown, opts?: CallOptions) => call("POST", path, json, opts),
    patch: (path: string, json?: unknown, opts?: CallOptions) => call("PATCH", path, json, opts),
    del: (path: string, opts?: CallOptions) => call("DELETE", path, undefined, opts),
    seed,
    insert,
    db,
    store,
    rows: (sql: string, ...params: Array<unknown>): Array<any> => store.prepare(sql).all(...params),
    row: (sql: string, ...params: Array<unknown>): any => store.prepare(sql).get(...params),
    run: <A, E>(effect: Effect.Effect<A, E, DbClient | SqlClient>) =>
      Effect.runPromise(effect.pipe(Effect.provide(dbLayer))),
    dbLayer,
    prepared,
    roundTrips,
    rowsReturned
  }
}

export type TestApp = ReturnType<typeof createTestApp>
