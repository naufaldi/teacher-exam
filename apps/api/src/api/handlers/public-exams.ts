import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder"
import { Effect } from "effect"
import { fetchPublicExamWithQuestions } from "../../lib/exams-query"
import { TeacherExamApi } from "../definition"
import { ApiPublicExamNotFound } from "../errors/http"

export const PublicExamsLive = HttpApiBuilder.group(
  TeacherExamApi,
  "publicExams",
  (handlers) =>
    handlers.handle("getPublicExam", ({ path }) =>
      Effect.gen(function*() {
        return (yield* fetchPublicExamWithQuestions(path.slug)) ??
          (yield* new ApiPublicExamNotFound({ error: "Public exam not found", code: "NOT_FOUND" }))
      }))
)
