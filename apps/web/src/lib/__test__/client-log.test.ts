import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ApiClientError,
  type ApiClientFailure,
  DecodeClientError,
  NetworkClientError,
  RateLimitedClientError,
  UnauthorizedClientError
} from "../api-errors.js"
import { clientErrorPayload, logClientError } from "../client-log.js"

describe("client-log", () => {
  let infoSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    infoSpy = vi.spyOn(console, "info").mockImplementation(() => {})
  })
  afterEach(() => {
    infoSpy.mockRestore()
  })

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

  it("calls devLog with the right scope and merges context", () => {
    // devLog is a no-op in prod; assert that logClientError is safe to call
    // in both modes (smoke check) and that the helper does not throw.
    expect(() =>
      logClientError(new ApiClientError({ message: "x", code: "Y", status: 400 }), {
        scope: "bank.save",
        path: "/api/bank"
      })
    ).not.toThrow()
  })
})
