import { makeSignature } from "better-auth/crypto"
import { ManagedRuntime } from "effect"
import { onTestFinished } from "vitest"
import { AuthServiceLive } from "../api/services/auth-service"
import { DbClient } from "../api/services/db"
import { initAuth } from "../lib/auth"
import type { TestApp } from "./sqlite-test-app"

export { AuthServiceLive }

/** Wires better-auth to the database of an app created with `authLayer: AuthServiceLive`. */
export async function withRealAuth(app: TestApp) {
  const runtime = ManagedRuntime.make(app.dbLayer)
  onTestFinished(() => runtime.dispose())
  const auth = initAuth(await runtime.runPromise(DbClient))
  const authCall = (path: string, body?: unknown, cookie = "") =>
    auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:5173", cookie },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    )
  const signIn = (email: string, password: string) => authCall("/sign-in/email", { email, password })
  return { ...app, auth, authCall, signIn }
}

/** Stores a live session for `userId` and returns its signed cookie. */
export async function sessionCookie(app: TestApp, userId: string): Promise<string> {
  app.store.prepare("INSERT INTO session (id, expires_at, token, user_id) VALUES (?, 4102444800000, ?, ?)")
    .run(`s-${userId}`, `tok-${userId}`, userId)
  const signature = await makeSignature(`tok-${userId}`, process.env["SESSION_SECRET"] ?? "")
  return `better-auth.session_token=${encodeURIComponent(`tok-${userId}.${signature}`)}`
}

export const cookiesFrom = (response: Response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ")

export const addAccount = (app: TestApp, userId: string, providerId: string, password: string | null = null) =>
  app.store.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES (?, ?, ?, ?, ?)")
    .run(`${providerId}-${userId}`, userId, providerId, userId, password)
