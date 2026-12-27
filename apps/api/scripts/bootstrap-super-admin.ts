import { Effect, Layer, Match } from "effect"
import { AdminService, AdminServiceLive } from "../src/api/services/admin-service.js"
import { getSharedDatabaseLayer, startDatabase } from "../src/api/services/bootstrap-db.js"
import { superAdminBootstrapSql } from "../src/lib/super-admin-bootstrap-sql.js"

const REFUSALS = {
  not_found: "No account uses this email. Sign in once with Google, then rerun.",
  unverified: "This account's email is not verified. Sign in with Google, then rerun.",
  no_google_account: "This account is not linked to Google. Sign in with Google, then rerun.",
  another_super_admin: "Another account is already the super admin. Nothing changed."
} as const

async function main() {
  const email = process.env["SUPER_ADMIN_EMAIL"]
  if (email === undefined || email.trim() === "") {
    throw new Error("Set SUPER_ADMIN_EMAIL to the Google email of the person who should be super admin")
  }

  if (process.argv.includes("--d1-sql")) {
    process.stdout.write(superAdminBootstrapSql(email))
    return
  }

  await startDatabase()
  const program = Effect.gen(function*() {
    const admin = yield* AdminService
    return yield* Effect.either(admin.bootstrapSuperAdmin(email))
  })
  const result = await Effect.runPromise(
    program.pipe(Effect.provide(AdminServiceLive.pipe(Layer.provide(getSharedDatabaseLayer()))))
  )
  if (result._tag === "Left") {
    const message = Match.value(result.left).pipe(
      Match.tag("SuperAdminBootstrapRefused", (e) => REFUSALS[e.reason]),
      Match.tag("ApiDatabaseError", (e) => `Database error: ${e.error}`),
      Match.exhaustive
    )
    console.error(`Super admin not granted: ${message}`)
    process.exit(1)
  }
  console.log(
    result.right.outcome === "granted"
      ? "Super admin granted. Sign in with Google and open /admin."
      : "This account is already the super admin. Nothing changed."
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
