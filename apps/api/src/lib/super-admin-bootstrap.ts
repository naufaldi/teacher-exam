import * as SqlClient from "@effect/sql/SqlClient"
import type * as SqlError from "@effect/sql/SqlError"
import { hashPassword } from "better-auth/crypto"
import { Data, Effect } from "effect"
import {
  createSuperAdminStatements,
  normalizeSuperAdminEmail,
  resetSuperAdminPasswordStatements,
  type SuperAdminCredentialInput,
  superAdminStatusSql
} from "./super-admin-bootstrap-sql"

export const SUPER_ADMIN_PASSWORD_MIN = 16
export const SUPER_ADMIN_PASSWORD_MAX = 128

export type SuperAdminBootstrapRefusal =
  | "weak_password"
  | "email_in_use"
  | "another_super_admin"
  | "legacy_google_holder"
  | "not_super_admin"
  | "incomplete_admin"

export class SuperAdminBootstrapRefused extends Data.TaggedError("SuperAdminBootstrapRefused")<{
  readonly reason: SuperAdminBootstrapRefusal
}> {}

export interface SuperAdminBootstrapInput {
  readonly email: string
  readonly password: string
  readonly mode: "create" | "reset"
}

export interface SuperAdminBootstrapResult {
  readonly outcome: "created" | "already_exists" | "password_reset"
  readonly userId: string
}

type AccountRow = {
  readonly id: string
  readonly email: string
  readonly role: string
  readonly credentials: number
  readonly otherProviders: number
}

const isPasswordAdminRecord = (row: AccountRow) => row.role === "super_admin" && Number(row.otherProviders) === 0

const isPasswordOnlyAdmin = (row: AccountRow) => isPasswordAdminRecord(row) && Number(row.credentials) === 1

export function isAcceptableSuperAdminPassword(password: string): boolean {
  return password.length >= SUPER_ADMIN_PASSWORD_MIN && password.length <= SUPER_ADMIN_PASSWORD_MAX
}

/** Fresh ids and the scrypt hash for one bootstrap run. The password itself never leaves this function. */
export function prepareSuperAdminCredential(
  email: string,
  password: string
): Effect.Effect<SuperAdminCredentialInput, SuperAdminBootstrapRefused> {
  return Effect.gen(function*() {
    if (!isAcceptableSuperAdminPassword(password)) {
      return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "weak_password" }))
    }
    const passwordHash = yield* Effect.promise(() => hashPassword(password))
    const id = () => crypto.randomUUID().replaceAll("-", "")
    return {
      email: normalizeSuperAdminEmail(email),
      passwordHash,
      userId: id(),
      accountId: id(),
      auditId: id(),
      username: `super-admin-${id().slice(0, 8)}`,
      nowMs: Date.now()
    }
  })
}

export function runSuperAdminBootstrap(
  input: SuperAdminBootstrapInput
): Effect.Effect<SuperAdminBootstrapResult, SuperAdminBootstrapRefused | SqlError.SqlError, SqlClient.SqlClient> {
  return Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const credential = yield* prepareSuperAdminCredential(input.email, input.password)
    const holders = () => sql.unsafe<AccountRow>(superAdminStatusSql())

    return yield* sql.withTransaction(Effect.gen(function*() {
      const existing = yield* sql<AccountRow>`
        SELECT id, email, role,
          (SELECT count(*) FROM account WHERE account.user_id = user.id AND account.provider_id = 'credential') AS credentials,
          (SELECT count(*) FROM account WHERE account.user_id = user.id AND account.provider_id <> 'credential') AS otherProviders
        FROM user WHERE lower(email) = ${credential.email}`
      const target = existing[0]
      const current = (yield* holders())[0]

      if (input.mode === "reset") {
        if (target === undefined || !isPasswordAdminRecord(target)) {
          return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "not_super_admin" }))
        }
        for (const statement of resetSuperAdminPasswordStatements(credential)) yield* sql.unsafe(statement)
        return { outcome: "password_reset" as const, userId: target.id }
      }

      if (target !== undefined && isPasswordOnlyAdmin(target)) {
        return { outcome: "already_exists" as const, userId: target.id }
      }
      if (target !== undefined && isPasswordAdminRecord(target)) {
        return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "incomplete_admin" }))
      }
      if (current !== undefined && !isPasswordAdminRecord(current)) {
        return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "legacy_google_holder" }))
      }
      if (target !== undefined) {
        return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "email_in_use" }))
      }
      if (current !== undefined) {
        return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "another_super_admin" }))
      }
      for (const statement of createSuperAdminStatements(credential)) yield* sql.unsafe(statement)
      const after = (yield* holders())[0]
      if (after === undefined || after.id !== credential.userId || !isPasswordOnlyAdmin(after)) {
        return yield* Effect.fail(new SuperAdminBootstrapRefused({ reason: "another_super_admin" }))
      }
      return { outcome: "created" as const, userId: credential.userId }
    }))
  })
}
