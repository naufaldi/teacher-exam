import type { PublicExamWithQuestions } from "@teacher-exam/shared"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { apiError, click, offline, renderRoute } from "../../__test__/render-route.js"
import { makeExamWithQuestions, makeMcqSingle } from "../../test/fixtures/exam.js"
import { Route } from "../share.$slug.js"

const EXAM = "GET /api/public/exams/share-abc"
const EXPORT = `${EXAM}/export`

const publicExam = (overrides: Partial<PublicExamWithQuestions> = {}) => ({
  ...makeExamWithQuestions(["Teks Narasi"]),
  title: "Lembar Publik",
  status: "final",
  discussionMd: "## Pembahasan singkat",
  publishedAt: "2026-05-08T00:00:00.000Z",
  questions: [makeMcqSingle(1)],
  ...overrides
})
const open = (reply: unknown) =>
  renderRoute(Route, "/share/share-abc", { [EXAM]: reply, [EXPORT]: new Response("file") }, { path: "/share/$slug" })
function openFailing(reply: unknown) {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  return open(reply)
}
const meta = (key: string) =>
  document.head.querySelector(`meta[name="${key}"], meta[property="${key}"]`)?.getAttribute("content")

describe("share/$slug route", () => {
  afterEach(() => vi.restoreAllMocks())

  it("shows accepted questions and every sheet part without signing in", async () => {
    const { calls } = await open(publicExam({
      questions: [makeMcqSingle(1), makeMcqSingle(2, "b", { status: "pending" })]
    }))
    expect(await screen.findByRole("heading", { name: "Lembar Publik" })).toBeInTheDocument()
    expect(calls.map((call) => call.route)).toEqual([EXAM])
    for (const text of ["Soal nomor 1", "LEMBAR JAWABAN", "KUNCI JAWABAN", "PEMBAHASAN"]) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    expect(screen.queryByText("Soal nomor 2")).toBeNull()
    const lj = within(document.querySelector<HTMLElement>("[data-print-section=\"lj\"]")!)
    expect([lj.getByText("A"), lj.getByText("D")]).toHaveLength(2)
  })

  it("sets link preview tags that keep the slug private", async () => {
    const title = "Bahasa Indonesia / Kelas 5 / Ulangan Harian"
    await open(publicExam({ title: "Bahasa Indonesia / Kelas 5 / formatif" }))
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument()
    expect(document.title).toBe(title)
    expect(meta("description")).toMatch(/Kelas 6 SD.*siap cetak/)
    expect(["og:title", "og:image", "og:image:type", "og:type", "og:locale", "og:url"].map((key) => meta(key)))
      .toEqual([title, "http://localhost:3000/og.png", "image/png", "website", "id_ID", "http://localhost:3000/"])
    expect(document.head.querySelector("link[rel=\"canonical\"]")).toHaveAttribute("href", "http://localhost:3000/")
  })

  it("renders math in questions, options and pembahasan", async () => {
    const question = {
      ...makeMcqSingle(1),
      text: "Hitung $\\frac{3}{4}$.",
      options: { a: "$15$", b: "1", c: "2", d: "3" }
    }
    const { container } = await open(publicExam({ questions: [question], discussionMd: "Gunakan $\\frac{1}{2}$." }))
    await screen.findByText("PEMBAHASAN")
    expect(container.querySelectorAll(".katex")).toHaveLength(3)
    expect(container.textContent).not.toContain("$")
  })

  it("downloads and prints through the public link", async () => {
    URL.createObjectURL = vi.fn(() => "blob:exam")
    URL.revokeObjectURL = vi.fn()
    HTMLAnchorElement.prototype.click = vi.fn()
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    const { calls } = await open(publicExam({ discussionMd: null }))
    await click("Unduh / Cetak")
    expect(screen.queryByText("PEMBAHASAN")).toBeNull()
    expect(screen.getByLabelText("Pembahasan")).toBeDisabled()
    await click("Unduh PDF Soal")

    await click("Unduh / Cetak")
    fireEvent.click(screen.getByLabelText("Kartu soal"))
    await click(/Unduh DOCX Kartu soal/)
    fireEvent.mouseDown(screen.getByRole("tab", { name: /kunci/i }))
    await click("Unduh / Cetak")
    await click("Unduh PDF Kunci Jawaban")
    await click("Unduh / Cetak")
    await click("Cetak Kunci Jawaban")
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new Event("afterprint"))

    expect(calls.filter((call) => call.route === EXPORT).map((call) => call.query.toString())).toEqual([
      "format=pdf&variant=soal",
      "format=docx&variant=kartu_soal",
      "format=pdf&variant=kunci"
    ])
  })

  it("explains a missing or private sheet", async () => {
    await openFailing(apiError(404, "Not found", "NOT_FOUND"))
    await waitFor(() => expect(screen.getByText("Lembar tidak ditemukan")).toBeInTheDocument())
    expect(screen.getByText(/tidak lagi publik/i)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /halaman login/i })).toHaveAttribute("href", "/")
  })

  it("offers a reload when loading fails", async () => {
    await openFailing(offline)
    await waitFor(() => expect(screen.getByRole("button", { name: "Muat ulang" })).toBeInTheDocument())
    expect(screen.getByText(/Gagal memuat lembar publik/)).toBeInTheDocument()
  })
})
