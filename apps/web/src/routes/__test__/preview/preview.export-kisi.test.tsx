import type { ExamDetailResponse } from "@teacher-exam/shared"
import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NetworkClientError } from "../../../lib/api-errors.js"
import { makeExamWithQuestions } from "../../../test/fixtures/exam.js"
import { mockExamExport, mockStreamDiscussion, previewTestCtx, renderPreviewPage } from "./setup.js"

const openMenu = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Unduh / Cetak" }))

const action = (format: string) => within(screen.getByRole("dialog")).getByRole("button", { name: new RegExp(format) })

describe("Preview export menu", () => {
  beforeEach(() => {
    previewTestCtx.mockLoaderData = makeExamWithQuestions(["Teks Narasi"], {
      overrides: { status: "final", discussionMd: null }
    })
  })

  it("downloads kisi-kisi and kartu soal from the single export menu", async () => {
    const user = userEvent.setup()
    renderPreviewPage()

    await openMenu(user)
    await user.click(screen.getByRole("radio", { name: "Kisi-kisi" }))
    await user.click(action("DOCX"))
    await openMenu(user)
    await user.click(screen.getByRole("radio", { name: "Kartu soal" }))
    await user.click(action("PDF"))

    expect(mockExamExport).toHaveBeenNthCalledWith(1, "exam-preview", "docx", "kisi_kisi")
    expect(mockExamExport).toHaveBeenNthCalledWith(2, "exam-preview", "pdf", "kartu_soal")
  })

  it("downloads the part shown in the active tab", async () => {
    const user = userEvent.setup()
    renderPreviewPage()

    await user.click(screen.getByRole("tab", { name: /kunci/i }))
    await openMenu(user)
    await user.click(action("PDF"))

    expect(mockExamExport).toHaveBeenCalledWith("exam-preview", "pdf", "kunci")
  })

  it("enables pembahasan export once pembahasan is generated", async () => {
    const user = userEvent.setup()
    mockStreamDiscussion.mockImplementationOnce(async (_id: string, onDone: (exam: ExamDetailResponse) => void) => {
      onDone({ ...makeExamWithQuestions(["Teks Narasi"]), discussionMd: "## Hasil" })
    })
    renderPreviewPage()

    await openMenu(user)
    expect(screen.getByRole("radio", { name: "Pembahasan" })).toBeDisabled()
    await user.keyboard("{Escape}")

    await user.click(screen.getByRole("button", { name: /generate pembahasan/i }))
    await openMenu(user)
    await user.click(screen.getByRole("radio", { name: "Pembahasan" }))
    await user.click(action("PDF"))

    expect(mockExamExport).toHaveBeenCalledWith("exam-preview", "pdf", "pembahasan")
  })

  it("tells the teacher when Kisi-kisi could not be downloaded", async () => {
    const user = userEvent.setup()
    mockExamExport.mockRejectedValueOnce(new NetworkClientError({ message: "Failed to fetch" }))
    renderPreviewPage()

    await openMenu(user)
    await user.click(screen.getByRole("radio", { name: "Kisi-kisi" }))
    await user.click(action("DOCX"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal mengunduh DOCX Kisi-kisi. Periksa koneksi internet lalu coba lagi."
    )
  })
})
