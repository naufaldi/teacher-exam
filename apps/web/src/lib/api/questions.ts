import {
  QuestionSchema,
  type RegenerateQuestionInput,
  type SetSoalImageInput,
  type UpdateQuestionInput,
  type UploadSoalImageInput
} from "@teacher-exam/shared"
import { fetchDecoded, jsonBody } from "./core.js"

export const questionsApi = {
  patch: (id: string, body: UpdateQuestionInput) =>
    fetchDecoded(`/questions/${id}`, QuestionSchema, jsonBody("PATCH", body)),
  regenerate: (id: string, body?: RegenerateQuestionInput) =>
    fetchDecoded(`/questions/${id}/regenerate`, QuestionSchema, jsonBody("POST", body ?? {})),
  undoRegenerate: (id: string) => fetchDecoded(`/questions/${id}/undo-regenerate`, QuestionSchema, { method: "POST" }),
  setImage: (id: string, body: SetSoalImageInput) =>
    fetchDecoded(`/questions/${id}/image`, QuestionSchema, jsonBody("POST", body)),
  uploadImage: (id: string, body: UploadSoalImageInput) =>
    fetchDecoded(`/questions/${id}/image/upload`, QuestionSchema, jsonBody("POST", body)),
  removeImage: (id: string) => fetchDecoded(`/questions/${id}/image`, QuestionSchema, { method: "DELETE" })
}
