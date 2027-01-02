import { Effect } from "effect"
import { expect, it } from "vitest"
import { createTestApp, type TestApp } from "../../__test__/sqlite-test-app"
import { TestAuthServiceLayer } from "../../api/services/auth-service"

const confirm = { confirm: "HAPUS" }
const refused = {
  status: 409,
  body: {
    _tag: "ApiConflict",
    error: "Akun super admin tidak bisa dihapus. Pindahkan peran super admin lebih dulu."
  }
}

function signedInApp(): TestApp {
  const app: TestApp = createTestApp({
    authLayer: TestAuthServiceLayer({
      getSession: (headers) =>
        Effect.sync(() => {
          const id = headers.get("x-test-user")
          return id && app.row("SELECT id FROM user WHERE id = ?", id)
            ? { user: { id, email: `${id}@example.invalid` }, session: { id, userId: id } }
            : null
        })
    })
  })
  return app
}

it("deletes only the signed-in user after the right confirmation and ends their session", async () => {
  const app = signedInApp()
  expect(await app.post("/account", { confirm: "SALAH" }))
    .toMatchObject({ status: 400, body: { _tag: "HttpApiDecodeError" } })
  expect(await app.get("/me")).toMatchObject({ status: 200, body: { id: "teacher" } })

  const { body, status } = await app.post("/account", confirm)
  expect({ body, status }).toEqual({ status: 200, body: { deleted: true } })
  expect(app.rows("SELECT id FROM user")).toEqual([{ id: "other" }])
  expect(await app.get("/me")).toMatchObject({ status: 401, body: { error: "Unauthorized" } })
})

it("keeps a super admin account, even when the role changed after the check", async () => {
  const app = signedInApp()
  app.seed.superAdmin()
  expect(await app.post("/account", confirm, { as: "admin" })).toMatchObject(refused)

  app.store.exec(`
    DROP INDEX user_single_super_admin;
    CREATE TRIGGER promote BEFORE DELETE ON user WHEN old.role = 'teacher' BEGIN
      UPDATE user SET role = 'super_admin' WHERE id = old.id;
      SELECT RAISE(IGNORE);
    END;
  `)
  expect(await app.post("/account", confirm)).toMatchObject(refused)
  expect(app.rows("SELECT id FROM user WHERE role = 'super_admin' ORDER BY id"))
    .toEqual([{ id: "admin" }, { id: "teacher" }])
})
