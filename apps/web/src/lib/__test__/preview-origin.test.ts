import { describe, expect, it } from "vitest"
import { resolvePreviewOrigin } from "../preview-origin"

describe("resolvePreviewOrigin", () => {
  it("uses the configured public origin and ignores Host headers", () => {
    expect(
      resolvePreviewOrigin({
        publicOrigin: "https://ujian-sekolah.naufaldi.com",
        forwardedHost: "evil.example",
        host: "attacker.test"
      })
    ).toBe("https://ujian-sekolah.naufaldi.com")
  })

  it("falls back to the production origin when no public origin is configured", () => {
    expect(
      resolvePreviewOrigin({
        forwardedHost: "evil.example",
        host: "attacker.test"
      })
    ).toBe("https://ujian-sekolah.naufaldi.com")
  })
})
