import {
  CurriculumBabTopicsResponseSchema,
  CurriculumCatalogResponseSchema,
  CurriculumTipsResponseSchema,
  type ExamSubject,
  type Grade
} from "@teacher-exam/shared"
import { cachedApiRequest } from "./cache.js"
import { fetchDecoded } from "./core.js"

const params = (subject: ExamSubject, grade: Grade) => new URLSearchParams({ subject, grade: String(grade) })

export const curriculumApi = {
  catalog: () =>
    cachedApiRequest("/curriculum/catalog", () => fetchDecoded("/curriculum/catalog", CurriculumCatalogResponseSchema)),
  babTopics: (subject: ExamSubject, grade: Grade) =>
    fetchDecoded(`/curriculum/bab-topics?${params(subject, grade)}`, CurriculumBabTopicsResponseSchema),
  tips: (input: { subject: ExamSubject; grade: Grade }) => {
    const path = `/curriculum/tips?${params(input.subject, input.grade)}`
    return cachedApiRequest(path, () => fetchDecoded(path, CurriculumTipsResponseSchema))
  }
}
