import { exams, questions } from "@teacher-exam/db"
import { Effect } from "effect"
import { expect, it, vi } from "vitest"
import { makeSqliteD1Fixture } from "../../__test__/sqlite-d1-fixture"
import { DbClient } from "../../api/services/db"
import { cloneExam, COPIED_EXAM_FIELDS } from "../exam-clone"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: {} }))

it("applies owner, copied fields, overrides and question status", async ({ onTestFinished }) => {
  const { close, layer, store } = makeSqliteD1Fixture()
  onTestFinished(close)
  store.exec(`
    INSERT INTO exams (id, user_id, title, grade, difficulty, school_name, instructions, class_context)
      VALUES ('src', 'teacher', 'Asli', 4, 'mudah', 'SD A', 'Petunjuk', 'Konteks');
    INSERT INTO questions (id, exam_id, number, text, correct_answer, status) VALUES ('q', 'src', 1, 'Soal', 'a', 'accepted');
  `)
  const id = await Effect.runPromise(
    Effect.gen(function*() {
      const db = yield* DbClient
      const [source] = yield* db.select().from(exams)
      const rows = yield* db.select().from(questions)
      return yield* cloneExam(source!, rows, {
        ownerId: "other",
        copy: COPIED_EXAM_FIELDS.filter((field) => field !== "classContext"),
        overrides: { title: "Salinan", schoolName: "SD B" },
        questionStatus: "pending"
      })
    }).pipe(Effect.provide(layer))
  )
  expect(
    store.prepare("SELECT user_id, title, school_name, instructions, class_context, status FROM exams WHERE id = ?")
      .get(id)
  )
    .toEqual({
      user_id: "other",
      title: "Salinan",
      school_name: "SD B",
      instructions: "Petunjuk",
      class_context: null,
      status: "draft"
    })
  expect(store.prepare("SELECT text, status FROM questions WHERE exam_id = ?").all(id)).toEqual([
    { text: "Soal", status: "pending" }
  ])
})

it.each([["teacher", "combine"], ["other", "default"]])(
  "keeps the source settings only for the same owner (%s)",
  async (ownerId, expected) => {
    const { close, layer, store } = makeSqliteD1Fixture()
    store.exec(`INSERT INTO exams (id, user_id, title, grade, difficulty, source_mode, free_topic)
      VALUES ('src', 'teacher', 'Asli', 4, 'mudah', 'combine', 'Pecahan')`)
    const id = await Effect.runPromise(
      Effect.gen(function*() {
        const db = yield* DbClient
        const [source] = yield* db.select().from(exams)
        return yield* cloneExam(source!, [], {
          ownerId,
          copy: COPIED_EXAM_FIELDS,
          overrides: {},
          questionStatus: "keep"
        })
      }).pipe(Effect.provide(layer))
    )
    expect(store.prepare("SELECT source_mode FROM exams WHERE id = ?").pluck().get(id)).toBe(expected)
    close()
  }
)
