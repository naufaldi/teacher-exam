import { Effect, Match } from "effect"
import { getSharedDatabaseLayer, startDatabase } from "../src/api/services/bootstrap-db.js"
import {
  createSuperAdminStatements,
  resetSuperAdminPasswordStatements,
  superAdminD1Script
} from "../src/lib/super-admin-bootstrap-sql.js"
import {
  prepareSuperAdminCredential,
  runSuperAdminBootstrap,
  SUPER_ADMIN_PASSWORD_MAX,
  SUPER_ADMIN_PASSWORD_MIN,
  type SuperAdminBootstrapRefusal
} from "../src/lib/super-admin-bootstrap.js"

const REFUSALS: Record<SuperAdminBootstrapRefusal, string> = {
  weak_password: `The password must be ${SUPER_ADMIN_PASSWORD_MIN}-${SUPER_ADMIN_PASSWORD_MAX} characters.`,
  email_in_use: "This email already belongs to a teacher account. Use a separate email for the super admin.",
  another_super_admin: "Another account is already the super admin. Nothing changed.",
  legacy_google_holder:
    "A super admin from the old Google bootstrap still exists. Demote it first (docs/ops/SUPER-ADMIN.md), then rerun.",
  not_super_admin: "No password super admin uses this email, so there is no password to reset.",
  incomplete_admin: "This super admin has no password yet (an interrupted bootstrap). Rerun with --reset-password."
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env["SUPER_ADMIN_PASSWORD"]
  if (fromEnv !== undefined && fromEnv.length > 0) return fromEnv
  if (process.stdin.isTTY) {
    throw new Error("Pipe the password on stdin or set SUPER_ADMIN_PASSWORD (for example with sops exec-env)")
  }
  const chunks: Array<Buffer> = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "")
}

async function main() {
  const email = process.env["SUPER_ADMIN_EMAIL"]
  if (email === undefined || email.trim() === "") {
    throw new Error("Set SUPER_ADMIN_EMAIL to the email the super admin signs in with")
  }
  const mode = process.argv.includes("--reset-password") ? "reset" : "create"
  const password = await readPassword()

  if (process.argv.includes("--d1-sql")) {
    const prepared = await Effect.runPromise(Effect.either(prepareSuperAdminCredential(email, password)))
    if (prepared._tag === "Left") {
      console.error(`Super admin not changed: ${REFUSALS[prepared.left.reason]}`)
      process.exit(1)
    }
    const statements = mode === "reset"
      ? resetSuperAdminPasswordStatements(prepared.right)
      : createSuperAdminStatements(prepared.right)
    process.stdout.write(superAdminD1Script(statements))
    return
  }

  await startDatabase()
  const result = await Effect.runPromise(
    Effect.either(runSuperAdminBootstrap({ email, password, mode })).pipe(Effect.provide(getSharedDatabaseLayer()))
  )
  if (result._tag === "Left") {
    const message = Match.value(result.left).pipe(
      Match.tag("SuperAdminBootstrapRefused", (e) => REFUSALS[e.reason]),
      Match.tag("SqlError", (e) => `Database error: ${e.message}`),
      Match.exhaustive
    )
    console.error(`Super admin not changed: ${message}`)
    process.exit(1)
  }
  const outcome = result.right.outcome
  console.log(
    Match.value(outcome).pipe(
      Match.when("created", () => "Super admin created. Sign in at /masuk-admin with this email and password."),
      Match.when("already_exists", () => "This email is already the super admin. Password unchanged."),
      Match.when("password_reset", () => "Password replaced and every admin session signed out."),
      Match.exhaustive
    )
  )
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
