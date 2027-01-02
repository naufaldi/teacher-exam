import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, click, fill, renderRoute, sequence } from "../../__test__/render-route.js"
import { makeProfile } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.profile.js"

const SAVE = "PATCH /api/me"
const profile = makeProfile({ school: "SDN Melati", profileCompleted: true })

async function open(save: unknown) {
  const view = await renderRoute(Route, "/profile", { "GET /api/me": profile, [SAVE]: save })
  await screen.findByRole("heading", { name: "Sari Wulandari" })
  return view
}

const upload = (file: File) => fireEvent.change(screen.getByLabelText("Logo sekolah"), { target: { files: [file] } })

describe("ProfilePage", () => {
  it("saves edited fields and the uploaded logo", async () => {
    const { sent } = await open(sequence(apiError(500, "Server sibuk"), { ...profile, name: "Sari W" }))
    expect(screen.getByLabelText(/Sekolah$/)).toHaveValue("SDN Melati")
    fill("Nama lengkap", " Sari W ")
    fill("Username", "SARI.W")
    fill("Alamat sekolah", "Jl. Melati 1")
    await click("Kelas 6")
    upload(new File(["x"], "logo.png", { type: "image/png" }))
    await screen.findByAltText("Logo sekolah")
    await click("Simpan perubahan")
    await screen.findByText("Server sibuk")
    await click("Simpan perubahan")
    await screen.findByText(/Tersimpan/)
    expect(screen.getByRole("heading", { name: "Sari W" })).toBeInTheDocument()
    expect(sent(SAVE)[1]).toEqual({
      name: "Sari W",
      school: "SDN Melati",
      schoolAddress: "Jl. Melati 1",
      schoolLogo: expect.stringMatching(/^data:image\/png;base64,/),
      username: "sari.w",
      gradesTaught: [5],
      subjectsTaught: ["bahasa_indonesia"]
    })
    await click("Hapus logo")
    expect(screen.queryByAltText("Logo sekolah")).toBeNull()
  })

  it.each([
    ["Nama lengkap", " ", "Nama wajib diisi."],
    [/Sekolah$/, " ", "Nama sekolah wajib diisi."],
    ["Username", "a!", /Username harus 3-32 karakter/]
  ])("rejects invalid %s", async (label, value, message) => {
    const { sent } = await open(profile)
    fill(label, value)
    fireEvent.submit(screen.getByLabelText(label))
    expect(screen.getByRole("alert")).toHaveTextContent(message)
    expect(sent(SAVE)).toEqual([])
  })

  it("rejects a non-image logo and an empty class list", async () => {
    await open(profile)
    upload(new File(["x"], "logo.gif", { type: "image/gif" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Logo harus PNG atau JPEG."))
    await click("Kelas 5")
    await click("Kelas 6")
    await click("Simpan perubahan")
    expect(screen.getByRole("alert")).toHaveTextContent("Pilih minimal satu kelas.")
  })
})
