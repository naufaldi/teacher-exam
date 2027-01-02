import { ApiClientError, DecodeClientError } from "./api-errors.js"

/** Error mapping that shows server and decoding messages and hides every other failure behind `fallback`. */
export const serverErrorOr = (fallback: string) => (err: unknown): string =>
  err instanceof ApiClientError || err instanceof DecodeClientError ? err.message : fallback
