import type { Question } from "@teacher-exam/shared"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { apiError, deferred, sequence } from "../../../__test__/render-route.js"
import { examDraftStore } from "../../../lib/exam-draft-store.js"
import { makeMcqMulti, makeTrueFalse } from "../../../test/fixtures/exam.js"
import {
  absent,
  btn,
  confirmReplace,
  dialog,
  failed,
  finalizeButton,
  findButton,
  findDialog,
  GET,
  gone,
  IMAGE,
  inputs,
  MODES,
  openEditor,
  openReview,
  patchQ,
  pending,
  press,
  q,
  regenQ,
  saveText,
  seen,
  sheet,
  type
} from "./harness.js"

const ADD = "POST /api/exams/E/questions"
const ORDER = "PUT /api/exams/E/questions/order"
const REMOVE = "DELETE /api/questions/q-1"
const key = (letter: string) => screen.getByLabelText(`Tandai pilihan ${letter} sebagai jawaban benar`)
const filled = { a: "Isi", b: "Isi", c: "Isi", d: "Isi" }
const renumbered = (...questions: Array<Question>) => sheet(questions.map((item, i) => ({ ...item, number: i + 1 })))

describe("Editing a question", () => {
  it("sends nothing for an unchanged edit and rolls back a failed one", async () => {
    const { sent } = await openReview("slow", [pending()], { [patchQ()]: apiError(500) })
    press("Simpan perubahan", await openEditor("slow"))
    expect(sent(patchQ())).toEqual([])
    await saveText("Teks baru", await openEditor("slow"))
    await seen("Gagal menyimpan perubahan")
    expect(screen.getByText("Soal nomor 1")).toBeInTheDocument()
  })

  it.each(["pending", "accepted"] as const)("sends only changed fields of a %s question", async (status) => {
    const { sent } = await openReview("slow", [q(1, { status })])
    await saveText("Teks baru", await openEditor("slow"))
    await seen("Soal disimpan")
    expect(screen.getByText("Teks baru")).toBeInTheDocument()
    expect(screen.getByText("Diedit")).toBeInTheDocument()
    expect(screen.queryByText("Diterima") !== null).toBe(status === "accepted")
    expect(sent(patchQ())).toEqual([{ _tag: "mcq_single", text: "Teks baru" }])
  })

  it("edits options and the key of a single-choice question", async () => {
    const { sent } = await openReview("fast", [q(1)])
    const editor = await openEditor("fast", 1)
    expect(screen.getByTestId("edit-option-preview-a")).toHaveTextContent("Pilihan A")
    type(inputs(editor)[0]!, " ")
    expect(btn("Simpan perubahan")).toBeDisabled()
    type(inputs(editor)[0]!, "Soal nomor 1")
    type(inputs(editor)[1]!, "Baru")
    press(key("B"))
    expect(editor).toHaveTextContent("Jawaban benar saat ini: B")
    press("Simpan perubahan")
    await seen("Soal disimpan")
    expect(sent(patchQ(1))).toEqual([{ _tag: "mcq_single", correct: "b", options: { ...q().options, a: "Baru" } }])
  })

  it("edits keys and statements of the other question types", async () => {
    const { sent } = await openReview("fast", [makeMcqMulti(2), makeTrueFalse(3)])
    let editor = await openEditor("fast", 2)
    press(key("A"))
    expect(btn("Simpan perubahan")).toBeDisabled()
    press(key("B"))
    expect(editor).toHaveTextContent("Jawaban benar: C, B (pilih 2–3)")
    press("Simpan perubahan")
    await waitFor(() => expect(sent(patchQ(2))).toEqual([{ _tag: "mcq_multi", correct: ["c", "b"] }]))

    editor = await openEditor("fast", 3)
    type(within(editor).getByPlaceholderText("Pernyataan 1"), "Baru")
    press(screen.getByLabelText("Pernyataan 2 Benar"))
    press("Simpan perubahan")
    await waitFor(() =>
      expect(sent(patchQ(3))).toEqual([{
        _tag: "true_false",
        statements: [
          { text: "Baru", answer: true },
          { text: "Pernyataan 2", answer: true },
          { text: "Pernyataan 3", answer: true }
        ]
      }])
    )
  })

  it("previews, inserts and repairs math notation", async () => {
    const options = { ...q().options, a: "rac{1}{5}" }
    const { sent } = await openReview(
      "fast",
      sheet([q(1, { text: "Hasil dari $124 imes 36$ adalah ....", options })], { subject: "matematika" })
    )
    const editor = await openEditor("fast")
    expect(screen.getByTestId("broken-math-warning")).toBeInTheDocument()
    expect(within(editor).getByText(/Panduan notasi matematika/)).toHaveAttribute("href", "/help/notasi-matematika")
    const option = screen.getByTestId("edit-option-preview-a")
    expect(option.querySelector(".katex")).not.toBeNull()
    type(inputs(editor)[1]!, "Pilihan A")
    expect(option.querySelector(".katex")).toBeNull()
    press("Simpan perubahan")
    await waitFor(() => expect(sent(patchQ())).toMatchObject([{ text: "Hasil dari $124 \\times 36$ adalah ...." }]))

    await openEditor("fast")
    const text = screen.getByLabelText<HTMLTextAreaElement>("Teks soal")
    type(text, "Hasil dari ")
    text.setSelectionRange(11, 11)
    press("Sisipkan kali")
    expect(text).toHaveValue("Hasil dari  $\\times$ ")
    const preview = screen.getByTestId("edit-question-preview")
    expect(preview.querySelector(".katex")).not.toBeNull()
    expect(preview.textContent).not.toContain("$")
  })

  it("draws, uploads and removes an image", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined }))
    const upload = { mediaType: "image/png", dataBase64: png } as const
    const drawing = deferred()
    const { sent } = await openReview("fast", [q()], {
      "POST /api/questions/q-1/image": sequence(apiError(500), drawing.handler),
      "POST /api/questions/q-1/image/upload": sequence(apiError(500), q(1, { image: { source: "upload", ...upload } })),
      "DELETE /api/questions/q-1/image": sequence(apiError(500), q())
    })
    const editor = await openEditor("fast")
    press("Gambar SVG", editor)
    await seen("Gambar gagal dibuat")
    press("Gambar model", editor)
    expect(btn("Gambar SVG", editor)).toBeDisabled()
    drawing.resolve(q(1, { image: IMAGE }))
    await seen("Gambar tersimpan")
    expect(sent("POST /api/questions/q-1/image")).toEqual([{ route: "svg" }, { route: "model" }])

    press("Hapus gambar", editor)
    await seen("Gagal menghapus gambar")
    press("Hapus gambar", editor)
    await seen("Gambar dihapus")
    expect(findButton("Hapus gambar", editor)).toBeNull()

    const pick = (file: File) =>
      fireEvent.change(within(editor).getByLabelText("Unggah gambar"), { target: { files: [file] } })
    pick(new File(["x"], "a.txt", { type: "text/plain" }))
    await seen("File gambar tidak valid")
    const file = new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "a.png", { type: "image/png" })
    pick(file)
    await seen("Unggah gagal")
    pick(file)
    await waitFor(() => expect(btn("Hapus gambar", editor)).toBeEnabled())
    expect(sent("POST /api/questions/q-1/image/upload")).toEqual([upload, upload])
  })
})

describe("Composing the sheet", () => {
  const [a, b, c] = [q(1), q(2), q(3)]

  it.each(MODES)("moves and deletes questions in %s mode", async (mode) => {
    const moving = deferred()
    const { sent } = await openReview(mode, [a, b, c], {
      [ORDER]: moving.handler,
      [REMOVE]: renumbered(b, c)
    })
    expect(btn("Naikkan soal 1")).toBeDisabled()
    expect(btn("Turunkan soal 3")).toBeDisabled()
    press("Naikkan soal 2")
    press("Naikkan soal 2")
    moving.resolve(renumbered(b, a, c))
    await seen("Soal 2 dipindah ke nomor 1")
    expect(sent(ORDER)).toEqual([{ questionIds: ["q-2", "q-1", "q-3"] }])
    await waitFor(() => expect(btn("Turunkan soal 1")).toHaveFocus())

    press("Hapus soal 2")
    press("Batal", await dialog())
    await waitFor(() => expect(findDialog()).toBeNull())
    expect(sent(REMOVE)).toEqual([])
    press("Hapus soal 2")
    expect(await dialog()).toHaveTextContent("Hapus soal 2?")
    press("Hapus soal", await dialog())
    await gone("Soal nomor 1")
    expect(screen.queryByText("3.")).toBeNull()
    expect(finalizeButton()).toBeEnabled()
  })

  it("adds a hand-written question of the chosen type", async () => {
    const { sent } = await openReview("slow", [a], { [ADD]: sequence(apiError(500), sheet([a, makeTrueFalse(2)])) })
    expect(btn("Hapus soal 1")).toBeDisabled()
    expect(screen.getByText(/minimal 1 soal/)).toBeInTheDocument()
    press("Tambah soal")
    const editor = await dialog()
    expect(btn("Simpan soal")).toBeDisabled()
    type(inputs(editor)[0]!, "Pernyataan guru")
    press("Pilihan ganda kompleks", editor)
    expect(editor.querySelectorAll("input[type=checkbox]")).toHaveLength(4)
    press("Benar/Salah", editor)
    expect(inputs(editor)[0]).toHaveValue("Pernyataan guru")
    for (const n of [1, 2, 3]) type(inputs(editor)[n]!, `P${n}`)
    press("Simpan soal")
    await seen("Gagal menambah soal")
    press("Simpan soal", editor)
    await seen("Soal ditambahkan")
    expect(findDialog()).toBeNull()
    expect(sent(ADD)[1]).toEqual({
      _tag: "true_false",
      text: "Pernyataan guru",
      statements: [1, 2, 3].map((n) => ({ text: `P${n}`, answer: true }))
    })
    expect(btn("Hapus soal 2")).toBeEnabled()
    expect(finalizeButton()).toBeEnabled()
  })

  it.each(MODES)("writes a failed question by hand in %s mode", async (mode) => {
    const exam = sheet([failed(1), b], { generationIncomplete: true, failedQuestionNumbers: [1] })
    const { sent } = await openReview(mode, exam, { [regenQ()]: apiError(500), [patchQ()]: q(1, { text: "Isi" }) })
    press(screen.getByTestId(`${mode}-regenerate-1`))
    await seen("Gagal mengganti soal")
    press("Tulis sendiri")
    const editor = await dialog()
    for (const input of inputs(editor)) {
      expect(input).toHaveValue("")
      type(input, "Isi")
    }
    press("Simpan soal")
    await seen("Isi")
    absent("generation-incomplete-banner")
    expect(findButton("Coba lagi")).toBeNull()
    expect(sent(patchQ())).toEqual([{
      _tag: "mcq_single",
      text: "Isi",
      options: filled,
      correct: "a",
      status: "accepted"
    }])
    expect(examDraftStore.getSnapshot()).toMatchObject({ generationIncomplete: false, failedQuestionNumbers: [] })
    expect(finalizeButton()).toBeEnabled()
  })

  it("keeps local decisions and failed replacements across moves and deletes", async () => {
    const [x, y, z] = [pending(1), pending(2), failed(3)]
    const { sent } = await openReview("slow", [x, y, z], {
      [regenQ(2)]: apiError(500),
      [ORDER]: renumbered(y, x, z),
      "DELETE /api/questions/q-3": renumbered(y, x)
    })
    press("Terima")
    await confirmReplace("Tolak")
    await seen("Regenerate gagal")
    press("Naikkan soal 2")
    await seen("Soal 2 dipindah ke nomor 1")
    expect(examDraftStore.getSnapshot()).toMatchObject({ generationIncomplete: true, failedQuestionNumbers: [3] })
    press("Hapus soal 3")
    press("Hapus soal", await dialog())
    await seen("Soal 3 dihapus")
    expect(examDraftStore.getSnapshot().generationIncomplete).toBe(false)
    expect(sent("DELETE /api/questions/q-3")).toHaveLength(1)
    press("Batalkan")
    expect(screen.getByText("1.")).toBeInTheDocument()
    expect(examDraftStore.getSnapshot().questions.map((item) => [item.id, item.number])).toEqual([["q-2", 1], [
      "q-1",
      2
    ]])
    expect(screen.getByText("1 dari 2 siap")).toBeInTheDocument()
  })

  it("reloads the sheet after a conflict", async () => {
    await openReview("slow", [pending(1), b, c], {
      [GET]: sequence(sheet([pending(1), b, c]), renumbered(c, a)),
      [ORDER]: apiError(409)
    })
    press("Turunkan soal 1")
    await seen("Gagal memindahkan soal")
    await gone("Soal nomor 2")
    expect(screen.getByText("1 dari 2 siap")).toBeInTheDocument()
  })

  it("stops adding at the maximum", async () => {
    await openReview("fast", Array.from({ length: 50 }, (_, i) => q(i + 1)))
    expect(btn("Tambah soal")).toBeDisabled()
    expect(screen.getByText(/maksimal 50 soal/)).toBeInTheDocument()
  })

  const { userId: _owner, ...foreign } = sheet([a, b])
  it.each([
    ["a final sheet", sheet([a, b], { status: "final" })],
    ["another teacher's sheet", foreign]
  ])("hides composing on %s", async (_, exam) => {
    await openReview("slow", exam)
    expect(findButton("Tambah soal")).toBeNull()
    expect(findButton("Hapus soal 1")).toBeNull()
  })
})
