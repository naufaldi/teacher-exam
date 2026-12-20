import { describe, expect, test } from "vitest"
import { renderPdfWithBrowserRun } from "../export-browser-run"

describe("Cloudflare Browser Run PDF", () => {
  test("asks the browser binding to render HTML as PDF", async () => {
    const calls: Array<{ action: string; html: string }> = []
    const pdf = await renderPdfWithBrowserRun(
      {
        quickAction: async (action, input) => {
          calls.push({ action, html: input.html })
          return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
        }
      },
      "<html><body>Lembar ujian</body></html>"
    )

    expect(calls).toEqual([{ action: "pdf", html: "<html><body>Lembar ujian</body></html>" }])
    expect(Array.from(pdf)).toEqual([0x25, 0x50, 0x44, 0x46])
  })
})
