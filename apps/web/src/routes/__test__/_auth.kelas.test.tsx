import { fireEvent, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, choose, click, type FakeApi, fill, renderRoute, sequence } from "../../__test__/render-route.js"
import { makeClass } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.kelas.js"

const LIST = "GET /api/classes"
const CREATE = "POST /api/classes"
const UPDATE = "PATCH /api/classes/cls-1"
const REMOVE = "DELETE /api/classes/cls-1"

const payload = {
  name: "Kelas 5A",
  schoolName: "SDN Jakarta",
  academicYear: "2025/2026",
  semester: "ganjil",
  defaultExamType: "formatif",
  defaultExamDate: "2026-05-14",
  defaultDurationMinutes: 60,
  defaultInstructions: "Kerjakan dengan teliti."
}

async function open(classes: Array<unknown>, api: FakeApi = {}) {
  const view = await renderRoute(Route, "/kelas", { [LIST]: classes, ...api })
  await screen.findByRole("heading", { level: 1, name: "Kelas" })
  return view
}

describe("Kelas route", () => {
  it("validates and creates a class template", async () => {
    const { sent } = await open([], { [CREATE]: sequence(apiError(500, "Server sibuk"), makeClass()) })
    await click(/tambah kelas/i)
    await screen.findByText(/lengkapi template kelas/i)
    expect(screen.getAllByText(/wajib diisi/i).length).toBeGreaterThan(0)

    fill(/nama kelas/i, payload.name)
    fill(/nama sekolah/i, payload.schoolName)
    fill(/tahun pelajaran/i, "2025/2027")
    await click(/tambah kelas/i)
    await screen.findByText(/tahun pelajaran harus berurutan/i)
    expect(sent(CREATE)).toEqual([])

    fill(/tahun pelajaran/i, payload.academicYear)
    await choose(/^semester$/i, "Ganjil")
    expect(screen.getByLabelText(/jenis ujian/i)).toHaveTextContent("Ulangan Harian")
    fill(/durasi default/i, "60")
    fill(/tanggal ujian/i, payload.defaultExamDate)
    fill(/petunjuk default/i, payload.defaultInstructions)
    await click(/tambah kelas/i)
    await screen.findByText("Server sibuk")
    await click(/tambah kelas/i)
    await screen.findByText(/kelas ditambahkan/i)
    expect(sent(CREATE)).toEqual([payload, payload])
    expect(screen.getByText("Kelas 5A")).toBeInTheDocument()
    expect(screen.getByLabelText(/nama kelas/i)).toHaveValue("")
  })

  it("edits and deletes the selected class", async () => {
    const next = { ...payload, schoolName: "SDN Baru", semester: "genap", defaultExamType: "tka" }
    const { calls, sent } = await open([makeClass()], { [UPDATE]: { ...makeClass(), ...next }, [REMOVE]: undefined })
    expect(screen.getByText(/SDN Jakarta · Ganjil/)).toBeInTheDocument()
    fireEvent.click(screen.getByText("Kelas 5A"))
    expect(screen.getByLabelText(/durasi default template/i)).toHaveValue(60)
    expect(screen.getByLabelText(/petunjuk default template/i)).toHaveValue(payload.defaultInstructions)
    expect(screen.queryByText(/lengkapi template sebelum dipakai di review/i)).toBeNull()
    expect(screen.getByRole("heading", { level: 3, name: /segera hadir/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/impor siswa/i)).toBeNull()
    expect(calls).toHaveLength(1)

    fill(/nama sekolah template/i, "SDN Baru")
    await choose(/semester template/i, "Genap")
    await choose(/jenis ujian template/i, "TKA")
    await click(/simpan template/i)
    await screen.findByText(/template kelas disimpan/i)
    expect(sent(UPDATE)).toEqual([next])
    expect(screen.getByText(/SDN Baru · Genap/)).toBeInTheDocument()

    await click(/hapus kelas/i)
    await click(/ya, hapus/i)
    await screen.findByText(/kelas dihapus/i)
    expect(sent(REMOVE)).toHaveLength(1)
    expect(screen.getByText("Belum ada kelas")).toBeInTheDocument()
    expect(screen.getByText("Pilih kelas")).toBeInTheDocument()
  })

  it("flags an incomplete legacy class and blocks saving it", async () => {
    const { sent } = await open([makeClass({ schoolName: null, academicYear: null })])
    fireEvent.click(screen.getByText("Kelas 5A"))
    expect(screen.getByText(/lengkapi template sebelum dipakai di review/i)).toBeInTheDocument()
    await click(/simpan template/i)
    await screen.findByText(/lengkapi template kelas/i)
    expect(sent(UPDATE)).toEqual([])
  })

  it("retries after the class list fails to load", async () => {
    await renderRoute(Route, "/kelas", { [LIST]: sequence(apiError(500, "Server sibuk"), [makeClass()]) })
    await screen.findByText("Server sibuk")
    await click("Coba lagi")
    await screen.findByText("Kelas 5A")
  })
})
