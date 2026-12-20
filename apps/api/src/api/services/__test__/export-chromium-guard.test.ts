import { describe, expect, it } from "vitest"
import { isAllowedExportResourceUrl, MAX_CONCURRENT_PDF_RENDERS } from "../export-chromium-guard"

describe("export Chromium guards", () => {
  it("caps concurrent PDF renders", () => {
    expect(MAX_CONCURRENT_PDF_RENDERS).toBeGreaterThan(0)
    expect(MAX_CONCURRENT_PDF_RENDERS).toBeLessThanOrEqual(2)
  })

  it("allows only data URLs and about:blank", () => {
    expect(isAllowedExportResourceUrl("data:image/png;base64,abc")).toBe(true)
    expect(isAllowedExportResourceUrl("about:blank")).toBe(true)
    expect(isAllowedExportResourceUrl("https://evil.example/x")).toBe(false)
    expect(isAllowedExportResourceUrl("file:///etc/passwd")).toBe(false)
    expect(isAllowedExportResourceUrl("http://127.0.0.1/secret")).toBe(false)
  })
})
