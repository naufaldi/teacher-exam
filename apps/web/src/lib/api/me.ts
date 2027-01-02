import { type UpdateProfileInput, UserProfileSchema } from "@teacher-exam/shared"
import { clearSessionCache } from "./cache.js"
import { fetchDecoded, jsonBody } from "./core.js"

export const meApi = {
  get: () => fetchDecoded("/me", UserProfileSchema),
  update: (body: UpdateProfileInput) =>
    fetchDecoded("/me", UserProfileSchema, jsonBody("PATCH", body)).finally(() => clearSessionCache())
}
