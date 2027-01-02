import { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import { createHmac } from "node:crypto"
import { expect, it, onTestFinished } from "vitest"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { setRateLimitD1, takePersistedRateLimitHit } from "../../api/lib/rate-limit-core"
import { AuthServiceLive } from "../../api/services/auth-service"
import { DbClient } from "../../api/services/db"
import { initAuth } from "../../lib/auth"

it("rejects more than 100 bound parameters like D1", async () => {
  const app = createTestApp({ driver: "d1" })
  const sql = await app.run(SqlClient)
  const query = async (n: number) =>
    (await app.run(Effect.either(sql.unsafe(`SELECT ${Array(n).fill("?").join(",")}`, Array(n).fill(1)))))._tag
  expect([await query(100), await query(101)]).toEqual(["Right", "Left"])
})

it("records a persisted rate-limit hit in two round trips", async () => {
  const { store } = createTestApp({ driver: "d1" })
  let trips = 0
  setRateLimitD1({
    prepare: (query) => ({
      bind: (...params) => ({
        run: async () => {
          trips++
          return store.prepare(query).run(...params)
        },
        first: async <T = unknown>() => {
          trips++
          return (store.prepare(query).get(...params) as T | undefined) ?? null
        }
      })
    })
  })
  onTestFinished(() => setRateLimitD1(undefined))
  const hit = () => Effect.runPromise(takePersistedRateLimitHit("k", [{ windowMs: 60_000, max: 1 }], 1_000_000))
  expect([await hit(), trips]).toEqual([{ allowed: true }, 2])
  expect([await hit(), trips]).toEqual([{ allowed: false, retryAfterSec: 60 }, 4])
})

it("looks up the session once per request", async () => {
  const app = createTestApp({ driver: "d1", authLayer: AuthServiceLive })
  initAuth(await app.run(DbClient))
  app.store.prepare("INSERT INTO session (id, expires_at, token, user_id) VALUES ('s', ?, 'tok', 'teacher')")
    .run(Date.now() + 7 * 86_400_000)
  const signature = createHmac("sha256", process.env["SESSION_SECRET"]!).update("tok").digest("base64")
  const headers = { cookie: `better-auth.session_token=${encodeURIComponent(`tok.${signature}`)}` }
  for (let i = 0; i < 2; i++) {
    app.roundTrips.length = 0
    expect((await app.get("/exams", { as: null, headers })).status).toBe(200)
    expect(app.roundTrips.filter((trip) => /from "session"/i.test(trip))).toHaveLength(1)
  }
})
