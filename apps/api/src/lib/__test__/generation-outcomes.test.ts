import { Cause, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { ApiDatabaseError } from "../../api/errors/http"
import { CurriculumReadError } from "../../api/services/curriculum-service"
import { AiGenerationError } from "../../errors"
import { classifyGenerationExit, classifyGenerationResult } from "../generation-outcomes"

describe("classifyGenerationResult", () => {
  it.each(
    [
      [{ _tag: "validation_error", details: "PDF wajib" }, "validation"],
      [{ _tag: "conflict_error", details: "PDF masih diproses" }, "conflict"],
      [{ _tag: "insufficient_materi", details: "Materi kurang" }, "insufficient_materi"],
      [{ _tag: "ai_error", message: "provider down" }, "ai"],
      [{ _tag: "database_error", message: "Gagal memuat PDF." }, "database"]
    ] as const
  )("marks %o as failed at the %s stage", (result, stage) => {
    expect(classifyGenerationResult(result)).toEqual({ status: "failed", failureStage: stage, questionsCount: null })
  })

  it("counts only real questions when a success has placeholders", () => {
    const body = { questions: [{}, {}, {}, {}, {}], generationIncomplete: true, failedQuestionNumbers: [2, 5] }
    expect(classifyGenerationResult({ _tag: "success", status: 201, body })).toEqual({
      status: "partial",
      failureStage: null,
      questionsCount: 3
    })
  })
})

describe("classifyGenerationExit", () => {
  it.each([
    [new AiGenerationError({ cause: "boom" }), "ai"],
    [new CurriculumReadError({ cause: "missing" }), "curriculum"],
    [new ApiDatabaseError({ error: "locked", code: "DATABASE_ERROR" }), "database"]
  ])("marks a thrown %s as failed at the %s stage", (error, stage) => {
    expect(classifyGenerationExit(Exit.fail(error))).toMatchObject({ status: "failed", failureStage: stage })
  })

  it("marks a defect as failed at an unknown stage", () => {
    expect(classifyGenerationExit(Exit.failCause(Cause.die(new Error("bug"))))).toMatchObject({
      status: "failed",
      failureStage: "unknown"
    })
  })
})
