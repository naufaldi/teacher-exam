import type {
  CurriculumBabTopicsResponse,
  CurriculumCatalogResponse,
  CurriculumTipsResponse,
  ExamSubject,
  Grade
} from "@teacher-exam/shared"
import {
  CurriculumBabTopicsResponseSchema,
  CurriculumCatalogResponseSchema,
  CurriculumTipsResponseSchema
} from "@teacher-exam/shared"
import type { Either } from "effect"
import type { ApiClientFailure } from "../api-errors.js"
import { cachedApiRequest } from "./cache.js"
import { fetchDecoded } from "./core.js"

export const curriculumApi = {
  catalog: (): Promise<Either.Either<CurriculumCatalogResponse, ApiClientFailure>> =>
    cachedApiRequest("/curriculum/catalog", () => fetchDecoded("/curriculum/catalog", CurriculumCatalogResponseSchema)),
  babTopics: (
    subject: ExamSubject,
    grade: Grade
  ): Promise<Either.Either<CurriculumBabTopicsResponse, ApiClientFailure>> => {
    const params = new URLSearchParams({ subject, grade: String(grade) })
    return fetchDecoded(`/curriculum/bab-topics?${params.toString()}`, CurriculumBabTopicsResponseSchema)
  },
  tips: (input: {
    subject: ExamSubject
    grade: Grade
  }): Promise<Either.Either<CurriculumTipsResponse, ApiClientFailure>> => {
    const params = new URLSearchParams({
      subject: input.subject,
      grade: String(input.grade)
    })
    const path = `/curriculum/tips?${params.toString()}`
    return cachedApiRequest(path, () => fetchDecoded(path, CurriculumTipsResponseSchema))
  }
}
