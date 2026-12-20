import { describe, expect, it } from "vitest"
import { mergeTrustedProxyAddresses } from "../ip-rate-limit"

describe("mergeTrustedProxyAddresses", () => {
  it("adds resolved proxy host addresses to the trusted IP list", () => {
    expect(
      mergeTrustedProxyAddresses(["127.0.0.1"], ["172.18.0.4", "not-an-ip"])
    ).toEqual(["127.0.0.1", "172.18.0.4"])
  })
})
