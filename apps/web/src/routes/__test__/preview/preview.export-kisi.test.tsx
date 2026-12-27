import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NetworkClientError } from "../../../lib/api-errors.js"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { mockExamExport, previewTestCtx, renderPreviewPage } from "./setup.js"

describe("Preview kisi-kisi and kartu soal", () => {
  it("downloads both sheets as docx next to the other export controls", () => {
    previewTestCtx.mockLoaderData = makeExamWithQuestions(["Teks Narasi"], {
      overrides: { status: "final" }
    })
    renderPreviewPage()

    screen.getByRole("button", { name: "Kisi-kisi" }).click()
    screen.getByRole("button", { name: "Kartu soal" }).click()

    expect(mockExamExport).toHaveBeenNthCalledWith(1, "exam-preview", "docx", "kisi_kisi")
    expect(mockExamExport).toHaveBeenNthCalledWith(2, "exam-preview", "docx", "kartu_soal")
  })

  it("tells the teacher when Kisi-kisi could not be downloaded", async () => {
    const user = userEvent.setup()
    previewTestCtx.mockLoaderData = makeExamWithQuestions(["Teks Narasi"], {
      overrides: { status: "final" }
    })
    mockExamExport.mockRejectedValueOnce(new NetworkClientError({ message: "Failed to fetch" }))
    renderPreviewPage()

    await user.click(screen.getByRole("button", { name: "Kisi-kisi" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal mengunduh Kisi-kisi. Periksa koneksi internet lalu coba lagi."
    )
  })
})
