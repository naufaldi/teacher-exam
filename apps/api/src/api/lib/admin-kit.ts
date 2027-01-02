import type { SqlError } from "@effect/sql/SqlError"
import { adminAuditLog, pdfUploads, user } from "@teacher-exam/db"
import type { AdminEditLock } from "@teacher-exam/shared"
import { and, eq, isNull, type SQL, sql } from "drizzle-orm"
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core"
import { Effect } from "effect"
import { deletePdfWrites, deleteTeacher, removeDeletedFileNow } from "../../lib/pdf-deletion"
import { type ApiDatabaseError, ApiValidationError422NoDetails } from "../errors/http"
import { conflict, notFound } from "../handlers/http-errors"
import { CurrentSuperAdmin } from "../middleware/super-admin"
import { type AppDb, DbClient } from "../services/db"
import { runDb } from "./db-effect"
import { findOne } from "./route-kit"
import { writeBatch } from "./write-batch"

type Write = Parameters<typeof writeBatch>[0][number]
export type AdminContext = { readonly db: AppDb; readonly actorId: string }
type Table = SQLiteTable & { readonly id: SQLiteColumn }
type Audit = { action: string; targetType: string; targetId: string; targetLabel: string }
type DetailedAudit = Audit & { detail: Record<string, unknown> }

/** The database client and the id of the signed-in super admin, for use at the top of a handler. */
export const adminContext = Effect.all({
  db: DbClient,
  actorId: Effect.map(CurrentSuperAdmin, (admin) => admin.userId)
})

export const audit = (action: string, targetType: string, targetId: string, targetLabel: string): Audit => ({
  action,
  targetType,
  targetId,
  targetLabel
})

export const detailed = (
  action: string,
  target: readonly [type: string, id: string, label: string],
  detail: Record<string, unknown>
): DetailedAudit => ({ ...audit(action, ...target), detail })

/** The audit detail holding the previous and new values of the changed fields. */
export const changes = (row: Record<string, unknown>, after: Record<string, unknown>) => ({
  before: Object.fromEntries(Object.keys(after).map((key) => [key, row[key]])),
  after
})

export const findTarget = <A>(query: Effect.Effect<ReadonlyArray<A>, SqlError, DbClient>, type: string, id: string) =>
  findOne(query, `${type} ${id} not found`)

export const invalid = (error: string) =>
  Effect.fail(new ApiValidationError422NoDetails({ error, code: "VALIDATION_ERROR" }))

export const stale = () => conflict("Data sudah berubah sejak dibuka. Muat ulang lalu coba lagi.")

export const locked = (lock: Exclude<AdminEditLock, "none">) =>
  conflict(
    lock === "attempts"
      ? "Sudah ada jawaban siswa, jadi perubahan ini ditolak agar nilai tetap sah."
      : "Sesi ujian sedang aktif atau terjadwal, jadi perubahan ini ditolak."
  )

const mismatch = (expected: string) => invalid(`Konfirmasi tidak cocok: ketik ${expected}`)

export const confirmMatches = (confirm: string, actual: string, expected: string) =>
  confirm.trim() === actual.trim() ? Effect.void : mismatch(expected)

/** Commits a change together with its audit row. */
export const auditedWrite = ({ actorId, db }: AdminContext, entry: Audit, write: Write) =>
  Effect.asVoid(writeBatch([db.insert(adminAuditLog).values({ actorUserId: actorId, ...entry }), write]))

/**
 * Commits `writes`, records the audit row only if the last of them changed exactly one row, then runs `then`
 * guarded by that audit row. Returns whether the audit row was written.
 */
function writeIfChanged(
  { actorId, db }: AdminContext,
  [table, rowId]: readonly [Table, string],
  writes: ReadonlyArray<Write>,
  entry: DetailedAudit,
  then?: (audited: SQL) => Write
) {
  const auditId = crypto.randomUUID()
  const record = db.insert(adminAuditLog).select(
    db.select({
      id: sql<string>`${auditId}`.as("id"),
      actorUserId: sql<string>`${actorId}`.as("actor_user_id"),
      action: sql<string>`${entry.action}`.as("action"),
      targetType: sql<string>`${entry.targetType}`.as("target_type"),
      targetId: sql<string>`${entry.targetId}`.as("target_id"),
      targetLabel: sql<string>`${entry.targetLabel}`.as("target_label"),
      detail: sql<string>`${JSON.stringify(entry.detail)}`.as("detail"),
      createdAt: sql<number>`${Date.now()}`.as("created_at")
    })
      .from(table)
      .where(and(eq(table.id, rowId), sql`changes() = 1`))
  )
  const audited = sql`exists (select 1 from "admin_audit_log" where "admin_audit_log"."id" = ${auditId})`
  return Effect.gen(function*() {
    yield* writeBatch([...writes, record, ...(then ? [then(audited)] : [])])
    const rows = yield* runDb(
      db.select({ id: adminAuditLog.id }).from(adminAuditLog).where(eq(adminAuditLog.id, auditId)).limit(1)
    )
    return rows.length > 0
  })
}

type VersionedTable = Table & { readonly updatedAt: SQLiteColumn }

type Edit = {
  readonly table: VersionedTable
  readonly row: { readonly id: string; readonly updatedAt: Date }
  readonly expected: string
  readonly update: (now: Date, unchanged: SQL | undefined) => Write
  readonly audit: DetailedAudit
  readonly guard?: SQL | undefined
  readonly then?: (audited: SQL) => Write
  readonly lock?: Effect.Effect<AdminEditLock, ApiDatabaseError, DbClient>
}

/**
 * Applies an edit atomically with its audit row, provided the row still has the version the admin saw.
 * Fails as locked when `lock` reports a lock after a lost race, and as stale otherwise.
 */
export function commitEdit(ctx: AdminContext, edit: Edit) {
  return Effect.gen(function*() {
    const version = Date.parse(edit.expected)
    if (Number.isNaN(version) || version !== edit.row.updatedAt.getTime()) return yield* stale()
    const now = new Date(Math.max(Date.now(), version + 1))
    const unchanged = and(eq(edit.table.id, edit.row.id), eq(edit.table.updatedAt, new Date(version)), edit.guard)
    const applied = yield* writeIfChanged(
      ctx,
      [edit.table, edit.row.id],
      [edit.update(now, unchanged)],
      edit.audit,
      edit.then
    )
    if (applied) return
    const lock = edit.lock ? yield* edit.lock : "none"
    return yield* lock === "none" ? stale() : locked(lock)
  })
}

/** Deletes a teacher account and its PDF content once the admin typed the teacher's email. */
export function deleteUser(actorId: string, id: string, confirm: string) {
  return Effect.gen(function*() {
    if (actorId === id) return yield* conflict("Super admin tidak bisa menghapus akunnya sendiri")
    const db = yield* DbClient
    const target = yield* findTarget(db.select().from(user).where(eq(user.id, id)).limit(1), "user", id)
    if (target.role === "super_admin") return yield* conflict("Akun super admin tidak bisa dihapus dari sini")
    if (confirm.trim().toLowerCase() !== target.email.toLowerCase()) return yield* mismatch("email guru")
    yield* deleteTeacher(target.id, [
      db.insert(adminAuditLog).values({
        actorUserId: actorId,
        ...audit("user.delete", "user", target.id, target.email)
      })
    ])
  })
}

/** Soft-deletes an uploaded PDF and removes its stored file once the admin typed its file name. */
export function deleteMaterial(actorId: string, id: string, confirm: string) {
  return Effect.gen(function*() {
    const db = yield* DbClient
    const upload = yield* findTarget(
      db.select().from(pdfUploads).where(and(eq(pdfUploads.id, id), isNull(pdfUploads.deletedAt))).limit(1),
      "material",
      id
    )
    yield* confirmMatches(confirm, upload.fileName, "nama file")
    const entry = detailed("material.delete", ["material", id, upload.fileName], {
      ownerId: upload.userId,
      fileSize: upload.fileSize,
      storageKey: upload.storageKey
    })
    const applied = yield* writeIfChanged({ db, actorId }, [pdfUploads, id], deletePdfWrites(db, id), entry)
    if (!applied) return yield* notFound(`material ${id} not found`)
    yield* removeDeletedFileNow(upload.storageKey)
  })
}
