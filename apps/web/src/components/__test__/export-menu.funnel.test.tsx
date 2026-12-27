import { type FunnelSink, type FunnelStage } from "@teacher-exam/shared/funnel"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { NetworkClientError } from "../../lib/api-errors.js"
import { installFunnelSink, resetFunnelSink } from "../../lib/sentry-client.js"
import { ExportMenu } from "../export-menu.js"

function recordingSink(): { sink: FunnelSink; stages: Array<FunnelStage>; networkStages: Array<FunnelStage> } {
  const stages: Array<FunnelStage> = []
  const networkStages: Array<FunnelStage> = []
  const sink: FunnelSink = {
    dsn: undefined,
    append(stage) {
      stages.push(stage)
    },
    network(stage) {
      networkStages.push(stage)
    }
  }
  return { sink, stages, networkStages }
}

describe("ExportMenu funnel", () => {
  afterEach(() => {
    resetFunnelSink()
  })

  it("records print when the guru chooses Cetak, PDF, or DOCX", async () => {
    const recorded = recordingSink()
    installFunnelSink(recorded.sink)
    const user = userEvent.setup()
    render(
      <ExportMenu
        onExport={() => undefined}
        onPrint={() => undefined}
      />
    )

    await user.click(screen.getByRole("button", { name: "Unduh" }))
    await user.click(screen.getByRole("button", { name: "Cetak" }))
    await user.click(screen.getByRole("button", { name: "Unduh" }))
    await user.click(screen.getByRole("button", { name: "PDF" }))
    await user.click(screen.getByRole("button", { name: "Unduh" }))
    await user.click(screen.getByRole("button", { name: "DOCX" }))

    expect(recorded.stages).toEqual(["print", "print", "print"])
    expect(recorded.networkStages).toEqual([])
  })
})

describe("ExportMenu failure", () => {
  it("tells the teacher why the download failed", async () => {
    const user = userEvent.setup()
    render(
      <ExportMenu
        onExport={() => Promise.reject(new Error("Berkas gagal dibuat. Coba unduh lagi sebentar lagi."))}
        onPrint={() => undefined}
      />
    )

    await user.click(screen.getByRole("button", { name: "Unduh" }))
    await user.click(screen.getByRole("button", { name: "PDF" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal mengunduh PDF. Berkas gagal dibuat. Coba unduh lagi sebentar lagi."
    )
    expect(screen.getByRole("button", { name: "Unduh" })).toBeEnabled()
  })

  it("explains a lost connection in Indonesian", async () => {
    const user = userEvent.setup()
    render(
      <ExportMenu
        onExport={() => Promise.reject(new NetworkClientError({ message: "Failed to fetch" }))}
        onPrint={() => undefined}
      />
    )

    await user.click(screen.getByRole("button", { name: "Unduh" }))
    await user.click(screen.getByRole("button", { name: "DOCX" }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Gagal mengunduh DOCX. Periksa koneksi internet lalu coba lagi.")
    expect(alert).not.toHaveTextContent("Failed to fetch")
  })
})
