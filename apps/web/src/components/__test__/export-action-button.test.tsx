import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { ApiClientError, NetworkClientError } from "../../lib/api-errors.js"
import { ExportActionButton } from "../export-action-button.js"

describe("ExportActionButton", () => {
  it("downloads when clicked", async () => {
    const user = userEvent.setup()
    const onExport = vi.fn(() => Promise.resolve())
    render(<ExportActionButton label="Kisi-kisi" onExport={onExport} />)

    await user.click(screen.getByRole("button", { name: "Kisi-kisi" }))

    expect(onExport).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("tells the teacher why Kartu soal could not be downloaded", async () => {
    const user = userEvent.setup()
    render(
      <ExportActionButton
        label="Kartu soal"
        onExport={() =>
          Promise.reject(
            new ApiClientError({
              message: "Berkas gagal dibuat. Coba unduh lagi sebentar lagi.",
              code: "EXPORT_FAILED",
              status: 502
            })
          )}
      />
    )

    await user.click(screen.getByRole("button", { name: "Kartu soal" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal mengunduh Kartu soal. Berkas gagal dibuat. Coba unduh lagi sebentar lagi."
    )
    expect(screen.getByRole("button", { name: "Kartu soal" })).toBeEnabled()
  })

  it("explains a lost connection in Indonesian instead of the browser message", async () => {
    const user = userEvent.setup()
    render(
      <ExportActionButton
        label="Kisi-kisi"
        onExport={() => Promise.reject(new NetworkClientError({ message: "Failed to fetch" }))}
      />
    )

    await user.click(screen.getByRole("button", { name: "Kisi-kisi" }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Gagal mengunduh Kisi-kisi. Periksa koneksi internet lalu coba lagi.")
    expect(alert).not.toHaveTextContent("Failed to fetch")
  })
})
