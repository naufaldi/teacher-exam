import { db } from "@teacher-exam/db"
import { Effect, Effectable, Layer } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildTestHandler } from "../../api/__test__/test-harness"
import { AdminManageService, type AdminManageServiceApi } from "../../api/services/admin-manage-service"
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
    listTemplates: unused,
    listAudit: unused
  } satisfies AdminServiceApi
)

const teacherEdits: Array<unknown> = []

const fakeManage = Layer.succeed(
  AdminManageService,
  {
    updateTeacher: (_actor, id, input) => Effect.sync(() => void teacherEdits.push({ id, input })),
    updateExam: unused,
    updateQuestion: unused,
    updateClass: unused,
    addStudent: unused,
    updateStudent: unused,
    removeStudent: unused,
    updateTemplate: unused,
    deleteTemplate: unused,
    deleteMaterial: unused,
    rescheduleSession: unused,
    correctGrade: unused
  } satisfies AdminManageServiceApi
)

const MANAGE_ENDPOINTS: Array<[string, string]> = [
  ["GET", "/api/admin/templates?offset=200"],
  ["GET", "/api/admin/audit?offset=200"],
  ["POST", "/api/admin/users/guru-2/update"],
  ["POST", "/api/admin/exams/exam-1/update"],
  ["POST", "/api/admin/questions/q-1/update"],
  ["POST", "/api/admin/classes/cls-1/update"],
  ["POST", "/api/admin/classes/cls-1/students"],
  ["POST", "/api/admin/classes/cls-1/students/stu-1/update"],
  ["POST", "/api/admin/classes/cls-1/students/stu-1/delete"],
  ["POST", "/api/admin/templates/tpl-1/update"],
  ["POST", "/api/admin/templates/tpl-1/delete"],
  ["POST", "/api/admin/materials/pdf-1/delete"],
  ["POST", "/api/admin/sessions/ses-1/reschedule"],
  ["POST", "/api/admin/results/res-1/correct"]
]

function buildApp() {
  return buildTestHandler({
    adminLayer: fakeAdmin,
    adminManageLayer: fakeManage,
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

describe("/api/admin management actions", () => {
  const send = (method: string, path: string, cookie?: string, body: unknown = {}) =>
    buildApp().request(path, {
      method,
      headers: { "content-type": "application/json", ...(cookie === undefined ? {} : { cookie }) },
      ...(method === "POST" ? { body: JSON.stringify(body) } : {})
    })

  it.each(MANAGE_ENDPOINTS)("asks anonymous visitors to sign in for %s %s", async (method, path) => {
    expect((await send(method, path)).status).toBe(401)
  })

  it.each(MANAGE_ENDPOINTS)("refuses an ordinary teacher for %s %s", async (method, path) => {
    expect((await send(method, path, "better-auth.session_token=guru")).status).toBe(403)
  })

  it("lets the super admin edit a teacher profile but never their email or role", async () => {
    teacherEdits.length = 0
    const profile = {
      expectedUpdatedAt: "2026-12-01T00:00:00.000Z",
      name: "Guru Dua",
      school: "SD Baru",
      schoolAddress: null
    }

    const sneaky = await send("POST", "/api/admin/users/guru-2/update", "better-auth.session_token=owner", {
      ...profile,
      email: "attacker@synthetic.test",
      role: "super_admin"
    })
    const ok = await send("POST", "/api/admin/users/guru-2/update", "better-auth.session_token=owner", profile)

    expect(sneaky.status).toBe(400)
    expect(ok.status).toBe(204)
    expect(teacherEdits).toEqual([{ id: "guru-2", input: profile }])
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
