import { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"
import { D1ClientLive } from "../d1-client"

describe("D1 Effect SQL client", () => {
  test("runs a parameterized select through the D1 binding", async () => {
    const rows = await Effect.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient
        return yield* sql`SELECT ${"ok"} as status`
      }).pipe(
        Effect.provide(
          D1ClientLive({
            prepare: (query) => ({
              bind: (..._params: Array<unknown>) => ({
                all: async () => ({ results: [{ status: "ok", query }] }),
                run: async () => ({ success: true }),
                raw: async () => [["ok"]]
              }),
              all: async () => ({ results: [{ status: "ok" }] }),
              run: async () => ({ success: true }),
              raw: async () => [["ok"]]
            })
          })
        )
      )
    )

    expect(rows[0]).toMatchObject({ status: "ok" })
  })
})
