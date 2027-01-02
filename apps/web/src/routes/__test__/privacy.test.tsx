import { screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { button, click, fill, renderRoute } from "../../__test__/render-route"
import { Route as AkunRoute } from "../_auth.akun"
import { Route as PolicyRoute } from "../kebijakan-privasi"
import { Route as PrivacyRoute } from "../privacy"

const HEADINGS = [
  "Data yang dikumpulkan",
  "Tujuan pemrosesan",
  "Jangka waktu penyimpanan",
  "Permintaan penghapusan",
  "Kontak",
  "Pihak ketiga"
]
const STATEMENTS = [
  "Menghapus akun menghapus data tersebut.",
  "Masuk memakai Google. Google menerima permintaan masuk dan mengirim nama, email, dan foto profil.",
  "Ujian Sekolah mengirim teks soal dan berkas PDF ke penyedia AI yang sedang dipakai. Penyedia itu adalah Anthropic, OpenAI, atau MiniMax.",
  "Sentry menerima laporan kesalahan dan nama tahap pemakaian ketika pemantauan kesalahan dinyalakan.",
  /Catatan mutu soal disimpan paling lama 90 hari dan ikut terhapus ketika ujiannya dihapus/,
  /Langfuse menerima/
]

it.each([["/privacy", PrivacyRoute], ["/kebijakan-privasi", PolicyRoute]] as const)(
  "%s shows the UU PDP notice",
  async (path, route) => {
    await renderRoute(route, path)
    expect((await screen.findAllByRole("heading", { level: 2 })).map((h) => h.textContent)).toEqual(HEADINGS)
    for (const statement of STATEMENTS) expect(screen.getByText(statement)).toBeInTheDocument()
    expect(screen.queryByText("Halaman tidak ditemukan")).toBeNull()
  }
)

it("deletes the account only after the teacher types HAPUS", async () => {
  const field = "Ketik HAPUS untuk menghapus akun"
  const { calls } = await renderRoute(AkunRoute, "/akun", { "POST /api/account": { deleted: true } })
  const replace = vi.fn()
  vi.stubGlobal("location", { ...window.location, replace })
  await screen.findByLabelText(field)
  expect(button("Hapus akun")).toBeDisabled()
  fill(field, "SALAH")
  expect(button("Hapus akun")).toBeDisabled()
  expect(calls).toHaveLength(0)

  fill(field, "HAPUS")
  expect(button("Hapus akun")).toBeEnabled()
  await click("Hapus akun")
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/"))
  expect(calls).toMatchObject([{ route: "POST /api/account", body: { confirm: "HAPUS" } }])
})
