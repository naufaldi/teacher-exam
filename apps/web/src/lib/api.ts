import { HealthResponseSchema } from "@teacher-exam/shared"
import { ApiError, RateLimitedError } from "./api-errors.js"
import { adminApi } from "./api/admin.js"
import { aiApi } from "./api/ai.js"
import { analyticsApi } from "./api/analytics.js"
import { bankApi } from "./api/bank.js"
import { classesApi } from "./api/classes.js"
import { apiFetch, apiFetchEither, fetchDecoded, setUnauthorizedHandler, unwrapApiEither } from "./api/core.js"
import { curriculumApi } from "./api/curriculum.js"
import { examsApi } from "./api/exams.js"
import { meApi } from "./api/me.js"
import { pdfUploadsApi } from "./api/pdf-uploads.js"
import { publicExamsApi } from "./api/public-exams.js"
import { questionsApi } from "./api/questions.js"
import { resultsApi } from "./api/results.js"
import { sessionsApi } from "./api/sessions.js"
import { templatesApi } from "./api/templates.js"

export { ApiError, apiFetch, apiFetchEither, RateLimitedError, setUnauthorizedHandler, unwrapApiEither }

export const api = {
  health: {
    get: () => fetchDecoded("/health", HealthResponseSchema)
  },
  exams: examsApi,
  ai: aiApi,
  pdfUploads: pdfUploadsApi,
  curriculum: curriculumApi,
  questions: questionsApi,
  me: meApi,
  publicExams: publicExamsApi,
  bank: bankApi,
  templates: templatesApi,
  classes: classesApi,
  sessions: sessionsApi,
  results: resultsApi,
  analytics: analyticsApi,
  admin: adminApi
}
