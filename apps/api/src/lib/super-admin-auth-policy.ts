import { user } from "@teacher-exam/db/schema"
import { APIError } from "better-auth/api"
import { eq } from "drizzle-orm"
import { runDb } from "../api/lib/db-effect"
import { runAuthDbEffect } from "../api/services/auth-service"
import type { AppDb } from "../api/services/db"

export const PASSWORD_SIGN_IN_PATH = "/sign-in/email"
const SUPER_ADMIN_SESSION_PATHS: ReadonlyArray<string> = [PASSWORD_SIGN_IN_PATH, "/change-password"]

export type SessionCreationDecision = "allow" | "deny_admin_session" | "deny_password_sign_in"

/**
 * The super admin may only hold sessions minted by password sign-in (or a password change).
 * Everyone else signs in with Google; password sign-in for them exists only for local dev auth.
 */
export function decideSessionCreation(input: {
  readonly role: string | undefined
  readonly path: string | undefined
  readonly devAuthEnabled: boolean
}): SessionCreationDecision {
  if (input.role === "super_admin") {
    return input.path !== undefined && SUPER_ADMIN_SESSION_PATHS.includes(input.path) ? "allow" : "deny_admin_session"
  }
  if (input.path === PASSWORD_SIGN_IN_PATH && !input.devAuthEnabled) return "deny_password_sign_in"
  return "allow"
}

/** better-auth never creates or links an account for the super admin; its password comes from the bootstrap. */
export function canCreateAccountFor(role: string | undefined): boolean {
  return role !== "super_admin"
}

export async function readUserRole(db: AppDb, userId: string): Promise<string | undefined> {
  const rows = await runAuthDbEffect(
    db,
    runDb(db.select({ role: user.role }).from(user).where(eq(user.id, userId)).limit(1))
  )
  return rows[0]?.role
}

export function invalidCredentials(): APIError {
  return new APIError("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" })
}
