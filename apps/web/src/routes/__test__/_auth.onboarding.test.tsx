import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, click, fill, renderRoute, sequence } from "../../__test__/render-route.js"
import { makeProfile } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.onboarding.js"

const SAVE = "PATCH /api/me"

async function open(save: unknown = makeProfile({ profileCompleted: true })) {
  const view = await renderRoute(Route, "/onboarding", {
    "GET /api/me": makeProfile(),
    [SAVE]: save,
    "GET /api/auth/get-session": null
  })
  await screen.findByText(/sari@sekolah.test/)
  return view
}

describe("OnboardingPage", () => {
  it.each([
    ["", "sari", { username: "sari" }],
    ["SD Nusantara", "sari", { username: "sari", school: "SD Nusantara" }],
    ["", "bu sari", { username: "bu.sari" }]
  ])("saves school %j and username %j, then opens generate", async (school, username, expected) => {
    const { router, sent } = await open()
    expect(screen.getByLabelText(/nama sekolah/i)).not.toBeRequired()
    expect(screen.getByText(/opsional/i)).toBeInTheDocument()
    expect(screen.getByText(/kop lembar/i)).toBeInTheDocument()
    fill(/nama sekolah/i, school)
    fill(/username/i, username)
    await click("Simpan")
    await waitFor(() => expect(router.state.location.pathname).toBe("/generate"))
    expect(sent(SAVE)).toEqual([{ ...expected, gradesTaught: [5, 6], subjectsTaught: ["bahasa_indonesia"] }])
    expect(sent("GET /api/auth/get-session")).toHaveLength(1)
  })

  it("requires a class and shows save errors inline", async () => {
    const { router, sent } = await open(sequence(apiError(409, "Username sudah dipakai")))
    await click("Kelas 5")
    await click("Kelas 6")
    await click("Simpan")
    expect(screen.getByRole("alert")).toHaveTextContent("Pilih minimal satu kelas.")
    expect(sent(SAVE)).toEqual([])
    await click("Kelas 4")
    await click("Simpan")
    await screen.findByText("Username sudah dipakai")
    expect(router.state.location.pathname).toBe("/onboarding")
  })
})
