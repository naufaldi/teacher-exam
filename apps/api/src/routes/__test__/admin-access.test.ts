import { db } from "@teacher-exam/db"
import { Effect, Effectable, Layer } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildTestHandler } from "../../api/__test__/test-harness"
import { AdminAccessDenied, AdminService, type AdminServiceApi } from "../../api/services/admin-service"
import { TestAuthServiceLayer } from "../../api/services/auth-service"
import { makeChain } from "./helpers"

const SESSIONS: Record<string, string> = {
  "better-auth.session_token=owner": "owner",
  "better-auth.session_token=guru": "guru-1"
}

const overview = {
  teachers: 2,
  exams: 3,
  publicSheets: 1,
  questions: 30,
  classes: 1,
  students: 20,
  templates: 0,
  sessions: 1,
  submissions: 5,
  materials: 0
}

const unused = () => Effect.die(new Error("not used in this test"))

const fakeAdmin = Layer.succeed(
  AdminService,
  {
    bootstrapSuperAdmin: unused,
    requireSuperAdmin: (userId) =>
      userId === "owner" ? Effect.succeed({ userId }) : Effect.fail(new AdminAccessDenied({ userId })),
    overview: () => Effect.succeed(overview),
    listUsers: unused,
    deleteUser: unused,
    listExams: unused,
    getExam: unused,
    setExamVisibility: unused,
    deleteExam: unused,
    listClasses: unused,
    deleteClass: unused,
    listSessions: unused,
    closeSession: unused,
    listSubmissions: unused,
    listMaterials: unused,
    listAudit: unused
  } satisfies AdminServiceApi
)

function buildApp() {
  return buildTestHandler({
    adminLayer: fakeAdmin,
    authLayer: TestAuthServiceLayer({
      getSession: (headers) => {
        const userId = SESSIONS[headers.get("cookie") ?? ""]
        if (userId === undefined) return Effect.succeed(null)
        return Effect.succeed({
          user: { id: userId, email: `${userId}@synthetic.test` },
          session: { id: `s-${userId}`, userId }
        })
      }
    })
  })
}

describe("/api/admin access", () => {
  it("asks anonymous visitors to sign in", async () => {
    const res = await buildApp().request("/api/admin/overview")
    expect(res.status).toBe(401)
  })

  it("refuses an ordinary teacher", async () => {
    const res = await buildApp().request("/api/admin/overview", {
      headers: { cookie: "better-auth.session_token=guru" }
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: "Forbidden" })
  })

  it("serves the super admin", async () => {
    const res = await buildApp().request("/api/admin/overview", {
      headers: { cookie: "better-auth.session_token=owner" }
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(overview)
  })
})

describe("POST /api/account for the super admin", () => {
  beforeEach(() => {
    vi.mocked(db.select).mockReturnValue(makeChain([{ id: "owner", role: "super_admin" }]))
    vi.mocked(db.delete).mockClear()
  })

  it("refuses to delete the only super admin account", async () => {
    const res = await buildApp().request("/api/account", {
      method: "POST",
      headers: { cookie: "better-auth.session_token=owner", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "HAPUS" })
    })

    expect(res.status).toBe(409)
    expect(db.delete).not.toHaveBeenCalled()
  })

  it("keeps an account that became super admin after the role check", async () => {
    vi.mocked(db.select).mockReturnValue(makeChain([{ id: "guru-1", role: "teacher" }]))
    class NothingDeleted extends Effectable.Class<Array<{ id: string }>, never, never> {
      commit() {
        return Effect.succeed([])
      }
    }
    const nothing = Object.assign(new NothingDeleted(), {
      where: () => nothing,
      returning: () => nothing
    })
    vi.mocked(db.delete).mockReturnValue(nothing as never)

    const res = await buildApp().request("/api/account", {
      method: "POST",
      headers: { cookie: "better-auth.session_token=guru", "content-type": "application/json" },
      body: JSON.stringify({ confirm: "HAPUS" })
    })

    expect(res.status).toBe(409)
  })
})
