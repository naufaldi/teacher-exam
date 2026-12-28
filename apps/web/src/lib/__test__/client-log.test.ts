import { describe, expect, it } from "vitest"
import {
  ApiClientError,
  type ApiClientFailure,
  DecodeClientError,
  NetworkClientError,
  RateLimitedClientError,
  UnauthorizedClientError
} from "../api-errors.js"
import { clientErrorPayload } from "../client-log.js"

describe("client-log", () => {
  it("returns a structured payload per error tag (exhaustive)", () => {
    const cases: Array<{ err: ApiClientFailure; expected: Record<string, unknown> }> = [
      {
        err: new UnauthorizedClientError({ message: "no session" }),
        expected: { tag: "UnauthorizedClientError", message: "no session" }
      },
      {
        err: new RateLimitedClientError({ retryAfterSec: 30, message: "slow down" }),
        expected: { tag: "RateLimitedClientError", retryAfterSec: 30, message: "slow down" }
      },
      {
        err: new ApiClientError({ message: "boom", code: "X", status: 500 }),
        expected: { tag: "ApiClientError", code: "X", status: 500, message: "boom", details: undefined }
      },
      {
        err: new NetworkClientError({ message: "offline" }),
        expected: { tag: "NetworkClientError", message: "offline" }
      },
      {
        err: new DecodeClientError({ message: "schema mismatch" }),
        expected: { tag: "DecodeClientError", message: "schema mismatch" }
      }
    ]

    for (const { err, expected } of cases) {
      expect(clientErrorPayload(err)).toStrictEqual(expected)
    }
  })
})
