import type { ExamWithQuestions } from "@teacher-exam/shared"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  type ApiCall,
  apiError,
  button,
  click,
  deferred,
  type FakeApi,
  fill,
  offline,
  renderRoute,
  sequence
} from "../../__test__/render-route.js"
import { examDraftStore } from "../../lib/exam-draft-store.js"
import {
  makeExam,
  makeExamWithQuestions,
  makeMcqMulti,
  makeMcqSingle,
  makeProfile,
  makeTrueFalse
} from "../../test/fixtures/exam.js"
import { Route } from "../_auth.preview.js"

const EXAM = "GET /api/exams/exam-preview"
const ME = "GET /api/me"
const DUPLICATE = "POST /api/exams/exam-preview/duplicate"
const EXPORT = "GET /api/exams/exam-preview/export"
const GENERATE = "POST /api/exams/exam-preview/discussion"
const SAVE = "PUT /api/exams/exam-preview/discussion"
const PREVIEW_URL = "/preview?examId=exam-preview"

const exam = (overrides: Partial<ExamWithQuestions> = {}) =>
  makeExamWithQuestions(["Teks Narasi"], { overrides: { status: "final", ...overrides } })
const profile = makeProfile({ school: "SD Negeri 1 Melati", schoolAddress: "Jl. Melati No. 12" })
const load = (reply: unknown, api: FakeApi = {}) =>
  renderRoute(Route, PREVIEW_URL, { [EXAM]: reply, [ME]: profile, ...api })

async function open(reply: unknown = exam(), api: FakeApi = {}) {
  const view = await load(reply, api)
  await screen.findByRole("heading", { name: "Preview Lembar" })
  return view
}

const subtitle = (text: string) => screen.getByText(text, { selector: "[data-screen-only] *" })
const section = (name: string) => document.querySelector<HTMLElement>(`[data-print-section="${name}"]`)!
const queries = (calls: Array<ApiCall>, route: string) =>
  calls.filter((call) => call.route === route).map((call) => call.query.toString())
const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const done = (discussionMd: string) => new Response(event("done", exam({ discussionMd })))
const failed = (message: string) => new Response(event("error", { message }))

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:exam")
  URL.revokeObjectURL = vi.fn()
  HTMLAnchorElement.prototype.click = vi.fn()
})

describe("Preview route", () => {
  it("loads the exam beside the profile and prints its header", async () => {
    const pending = deferred()
    const { router, sent } = await open(pending.handler, {
      [ME]: () => {
        pending.resolve(exam({
          topics: ["Ekosistem", "Energi"],
          subject: "ipas",
          grade: 5,
          examType: "sas",
          examDate: "2026-10-12",
          classContext: "Siswa perlu contoh konkret."
        }))
        return profile
      }
    })
    expect(sent(ME)).toHaveLength(1)
    expect(examDraftStore.getSnapshot()).toMatchObject({
      subject: "ipas",
      grade: 5,
      topic: "Ekosistem, Energi",
      classContext: "Siswa perlu contoh konkret.",
      metadata: { examType: "sas", schoolName: "SD Nusantara", schoolAddress: "Jl. Melati No. 12" }
    })
    const header = subtitle("PENILAIAN AKHIR SEMESTER · IPAS — Kelas 5 SD")
    expect(document.body.textContent).not.toMatch(/\bipas\b/)
    const soal = within(section("soal"))
    for (const text of ["SD Nusantara", "Jl. Melati No. 12", "Hari/Tanggal : 12 Oktober 2026"]) {
      expect(soal.getByText(text)).toBeInTheDocument()
    }
    expect(within(section("kunci")).getByText("Ekosistem · Energi")).toBeInTheDocument()
    const credit = soal.getByRole("link", { name: "Dibuat dengan Ujian Sekolah" })
    expect(credit).toHaveAttribute("href", "https://ujian-sekolah.naufaldi.com")
    expect(section("soal").querySelector("[data-preview-frame]")?.lastElementChild).toContainElement(credit)

    for (const control of [header, button("Unduh / Cetak")]) {
      expect(control.closest("[data-screen-only]")).toHaveAttribute("data-no-print")
      expect(control.closest("[data-print-content]")).toBeNull()
    }
    await click(/Kembali ke Riwayat/)
    await waitFor(() => expect(router.state.location.pathname).toBe("/history"))
  })

  it.each([
    ["a blank letterhead when the exam has no school", profile, "Jl. Melati No. 12"],
    ["no address when the profile fails", apiError(500), ""]
  ])("prints %s", async (_, reply, schoolAddress) => {
    await open(exam({ schoolName: null, subject: "bahasa_inggris" }), { [ME]: reply })
    expect(examDraftStore.getSnapshot().metadata).toMatchObject({ schoolName: "", schoolAddress })
    expect(subtitle("ULANGAN HARIAN · Bahasa Inggris — Kelas 6 SD")).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\bbahasa_inggris\b/)
  })

  it.each([
    [PREVIEW_URL, "/review", { examId: "exam-preview", mode: "slow" }],
    ["/preview", "/dashboard", {}]
  ])("redirects %s to %s", async (url, pathname, search) => {
    const { router } = await renderRoute(Route, url, { [EXAM]: exam({ status: "draft", reviewMode: "slow" }) })
    await waitFor(() => expect(router.state.location).toMatchObject({ pathname, search }))
  })

  it("prints each question type once with its answer key and points", async () => {
    await open(exam({
      instructions: null,
      questions: [
        { ...makeMcqSingle(1, "b"), options: { a: "pohon", b: "sungai", c: "gunung", d: "sekolah" } },
        { ...makeMcqMulti(2), options: { a: "a. padi", b: "b. jagung", c: "c. tebu", d: "d. kopi" } },
        makeTrueFalse(3)
      ]
    }))
    const soal = section("soal")
    expect(soal.textContent).toContain("a.pohonb.sungaic.gunungd.sekolah")
    expect(soal.textContent).toContain("a.padib.jagungc.tebud.kopi")
    expect(soal.textContent?.match(/a\./g)).toHaveLength(2)
    expect(soal.querySelector("ol")).toBeNull()
    expect(within(soal).getByRole("table").textContent).toBe("PernyataanBSPernyataan 1Pernyataan 2Pernyataan 3")
    const kunci = within(section("kunci"))
    for (const text of ["B", "A, C", "B, S, B", "100/3 poin", "Total: 100 poin"]) {
      expect(kunci.getByText(text)).toBeInTheDocument()
    }
  })

  it("renders math, figures and print-safe images", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`
    await open(exam({
      discussionMd: "## 1. Pecahan\n**Jawaban Benar: A**\n\nNilainya $\\frac{3}{4}$. Tulis ` $\\frac{1}{2}$ `.",
      questions: [{
        ...makeMcqSingle(1),
        text: "Hitung $\\frac{3}{4}$ dari 20.",
        options: { a: "$15$", b: "$10$", c: "$5$", d: "$20$" },
        figure: { type: "circle", radius: 7 },
        image: { source: "svg", svg }
      }]
    }))
    const soal = section("soal")
    expect(soal.querySelectorAll(".katex")).toHaveLength(5)
    expect(soal.textContent).not.toContain("$")
    expect(soal.querySelector("[data-figure-svg]")?.innerHTML).toContain("r=\"56\"")
    expect(soal.querySelector("[data-soal-image]")?.getAttribute("style")).toContain("grayscale")

    const pembahasan = section("pembahasan")
    expect(pembahasan.querySelectorAll(".katex")).toHaveLength(1)
    expect(pembahasan.querySelector("code")?.textContent).toBe("$\\frac{1}{2}$")
    expect(within(pembahasan).queryByText(/generate pembahasan/i)).toBeNull()
  })

  it("hides answer keys and pembahasan when printing for students", async () => {
    const { container } = await open()
    const css = container.querySelector("style")?.textContent ?? ""
    const hides = (scope: string, part: string) =>
      css.includes(`body[data-print-scope="${scope}"] [data-print-section="${part}"]`)
    expect(["soal", "lj", "kunci", "pembahasan", "kartu"].filter((part) => hides("siswa", part)))
      .toEqual(["kunci", "pembahasan", "kartu"])
    expect([hides("soal", "lj"), hides("lj", "kunci"), hides("kunci", "soal"), hides("pembahasan", "soal")])
      .toEqual([true, true, true, true])
  })

  it("downloads the active tab's part and explains a failed download", async () => {
    const { calls } = await open(exam(), { [EXPORT]: sequence(new Response("pdf"), offline) })
    expect(screen.getByText(/2 soal tersimpan otomatis di/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Bank Soal" })).toHaveAttribute("href", "/bank-soal")

    fireEvent.mouseDown(screen.getByRole("tab", { name: /kunci/i }))
    expect(screen.queryByText(/tersimpan otomatis/)).toBeNull()
    await click("Unduh / Cetak")
    await click("Unduh PDF Kunci Jawaban")
    await click("Unduh / Cetak")
    fireEvent.click(screen.getByLabelText("Kisi-kisi"))
    await click("Unduh DOCX Kisi-kisi")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal mengunduh DOCX Kisi-kisi. Periksa koneksi internet lalu coba lagi."
    )
    expect(queries(calls, EXPORT)).toEqual(["format=pdf&variant=kunci", "format=docx&variant=kisi_kisi"])
  })

  it("opens a confirmed copy in Review and stays put when copying fails", async () => {
    const copy = makeExam({ id: "copy", reviewMode: "slow" })
    const { router, sent } = await open(exam(), { [DUPLICATE]: sequence(offline, copy) })
    await click("Edit lembar")
    expect(sent(DUPLICATE)).toHaveLength(0)
    await click("Edit salinan", screen.getByRole("alertdialog"))
    expect(await screen.findByRole("alert")).toHaveTextContent("Gagal membuka salinan")
    expect(router.state.location.pathname).toBe("/preview")

    await click("Edit lembar")
    await click("Edit salinan")
    await waitFor(() =>
      expect(router.state.location).toMatchObject({ pathname: "/review", search: { examId: "copy", mode: "slow" } })
    )
  })

  it("hides owner actions on another teacher's sheet", async () => {
    await open({ ...exam({ discussionMd: "Isi pembahasan", discussionStale: true }), userId: undefined })
    expect(screen.getByText("Isi pembahasan")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Edit lembar|Edit pembahasan|Buat ulang/ })).toBeNull()
    expect(screen.queryByText(/Soal sudah berubah/)).toBeNull()
  })
})

describe("Preview pembahasan", () => {
  it("streams text, offers a retry after failures and then enables export", async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>
    const live = new Response(
      new ReadableStream<Uint8Array>({
        start: (c) => {
          stream = c
        }
      })
    )
    const push = (chunk: string) => stream.enqueue(new TextEncoder().encode(chunk))
    const { calls } = await open(exam(), {
      [GENERATE]: sequence(offline, () => live, done("## Hasil")),
      [EXPORT]: new Response("pdf")
    })
    await click("Unduh / Cetak")
    expect(screen.getByLabelText("Pembahasan")).toBeDisabled()
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    await click("Generate Pembahasan")
    expect(await screen.findByRole("alert")).toHaveTextContent(/Koneksi terputus/)
    await click("Coba Lagi")
    push(event("chunk", { text: "Langkah pertama" }))
    expect(await screen.findByText("Langkah pertama")).toBeInTheDocument()
    push(event("error", { message: "Pembahasan terputus." }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Pembahasan terputus.")
    expect(screen.queryByText("Langkah pertama")).toBeNull()

    await click("Coba Lagi")
    expect(await screen.findByRole("heading", { name: "Hasil" })).toBeInTheDocument()
    expect(queries(calls, GENERATE)).toEqual(["", "", ""])
    await click("Unduh / Cetak")
    fireEvent.click(screen.getByLabelText("Pembahasan"))
    await click(/Unduh PDF Pembahasan/)
    await waitFor(() => expect(queries(calls, EXPORT)).toEqual(["format=pdf&variant=pembahasan"]))
  })

  it("flags stale text and replaces it only after a confirmed regeneration succeeds", async () => {
    const stale = exam({ discussionMd: "Versi lama", discussionStale: true })
    const { calls } = await open(stale, { [GENERATE]: sequence(failed("Gagal."), done("Versi baru")) })
    expect(screen.getByText(/Soal sudah berubah/)).toBeInTheDocument()
    await click("Buat ulang")
    expect(queries(calls, GENERATE)).toEqual([])
    await click("Ganti pembahasan", screen.getByRole("alertdialog"))
    expect(await screen.findByRole("alert")).toHaveTextContent("Gagal.")
    expect(screen.getByText("Versi lama")).toBeInTheDocument()

    await click("Buat ulang")
    await click("Ganti pembahasan")
    expect(await screen.findByText("Versi baru")).toBeInTheDocument()
    expect(queries(calls, GENERATE)).toEqual(["replace=true", "replace=true"])
    expect(screen.queryByText(/Soal sudah berubah/)).toBeNull()
  })

  it("saves a hand edit", async () => {
    const stale = exam({ discussionMd: "Versi lama", discussionStale: true })
    const { sent } = await open(stale, { [SAVE]: exam({ discussionMd: "Versi guru" }) })
    await click("Edit pembahasan")
    fill("Teks pembahasan", "Versi guru")
    await click("Simpan")
    await waitFor(() => expect(screen.queryByLabelText("Teks pembahasan")).toBeNull())
    expect(sent(SAVE)).toEqual([{ discussionMd: "Versi guru" }])
    expect(screen.getByText("Versi guru")).toBeInTheDocument()
    expect(screen.queryByText(/Soal sudah berubah/)).toBeNull()
  })
})
