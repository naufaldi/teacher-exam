import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { user } from "@teacher-exam/db"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { deleteTeacher } from "../../lib/pdf-deletion"
import { TeacherExamApi } from "../definition"
import { ApiConflict } from "../errors/http"
import { runDb } from "../lib/db-effect"
import { CurrentUser } from "../middleware/auth"
import { DbClient } from "../services/db"

export const AccountLive = HttpApiBuilder.group(
  TeacherExamApi,
  "account",
  (handlers) =>
    handlers.handle("deleteAccount", () =>
      Effect.gen(function*() {
        const { userId } = yield* CurrentUser
        const db = yield* DbClient
        const rows = yield* runDb(db.select({ role: user.role }).from(user).where(eq(user.id, userId)).limit(1))
        if (rows[0]?.role === "super_admin") {
          return yield* Effect.fail(
            new ApiConflict({ error: "Akun super admin tidak bisa dihapus. Pindahkan peran super admin lebih dulu." })
          )
        }
        if (!(yield* deleteTeacher(userId))) {
          return yield* Effect.fail(
            new ApiConflict({ error: "Akun super admin tidak bisa dihapus. Pindahkan peran super admin lebih dulu." })
          )
        }
        return { deleted: true as const }
      }))
)
