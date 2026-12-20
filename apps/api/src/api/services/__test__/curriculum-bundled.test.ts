import type { ExamSubject } from "@teacher-exam/shared"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"
import { CurriculumService, CurriculumServiceLive } from "../curriculum-service"

describe("bundled curriculum corpus", () => {
  test("loads Matematika kelas 5 without a Node filesystem layer", async () => {
    const text = await Effect.runPromise(
      Effect.gen(function*() {
        const curriculum = yield* CurriculumService
        return yield* curriculum.getText("matematika" as ExamSubject, 5)
      }).pipe(Effect.provide(CurriculumServiceLive))
    )

    expect(text).toMatch(/^# Matematika — Kelas (5|V) /m)
    expect(text).toContain("## Bab ")
  })
})
