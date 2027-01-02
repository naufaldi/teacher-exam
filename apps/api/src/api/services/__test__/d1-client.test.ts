import { SqlClient } from "@effect/sql/SqlClient"
import { Effect } from "effect"
import { expect, test } from "vitest"
import { createTestApp } from "../../../__test__/sqlite-test-app"
import { ApiDatabaseError } from "../../errors/http"
import { runDb } from "../../lib/db-effect"

test("runs parameterized queries through the D1 binding and maps SQL errors", async () => {
  const app = createTestApp({ driver: "d1" })
  const query = (table: string) =>
    app.run(
      Effect.flatMap(SqlClient, (sql) => Effect.either(runDb(sql`SELECT id FROM ${sql(table)} WHERE id = ${"other"}`)))
    )
  expect(await query("user")).toMatchObject({ right: [{ id: "other" }] })
  const failed = await query("missing_table")
  expect(failed).toMatchObject({ left: expect.any(ApiDatabaseError) })
  expect(failed).toMatchObject({ left: { error: "Failed to execute D1 statement" } })
})
