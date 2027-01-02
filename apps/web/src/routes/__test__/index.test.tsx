import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { click, type FakeApi, offline, renderRoute } from "../../__test__/render-route"
import { shouldHydratePrerenderedRoot } from "../../lib/landing-bootstrap"
import { Route } from "../index"

const SESSION = "GET /api/auth/get-session"
const SIGN_IN = "POST /api/auth/sign-in/social"
const LOGIN = "Masuk dengan akun Google"
const open = (api: FakeApi = {}, url = "/") => renderRoute(Route, url, { [SESSION]: null, ...api })

describe("Landing route", () => {
  it("sends signed-in teachers to the dashboard", async () => {
    const { router } = await open({ [SESSION]: { user: { id: "u1" }, session: { id: "s1" } } })
    await waitFor(() => expect(router.state.location.pathname).toBe("/dashboard"))
  })

  it("offers Google sign-in with an absolute callback even when the session lookup fails", async () => {
    const { sent } = await open({ [SESSION]: offline, [SIGN_IN]: { redirect: false } }, "/?reason=session_expired")
    expect(await screen.findByRole("alert")).toHaveTextContent("Sesi berakhir")
    await click(LOGIN)
    await waitFor(() =>
      expect(sent(SIGN_IN)).toMatchObject([{ provider: "google", callbackURL: `${window.location.origin}/dashboard` }])
    )
  })

  it("names the product, its real coverage and the privacy policy", async () => {
    await open()
    await screen.findByRole("heading", { name: /Buat Soal Ujian Sekolah/i })
    expect(screen.getAllByRole("main")).toHaveLength(1)
    for (
      const text of [
        "Ujian Sekolah",
        "5 mapel",
        /Matematika kelas 1–6/,
        /Bahasa Indonesia kelas 1–3 dan 5–6/,
        /Pendidikan Pancasila kelas 1–2 dan 4–6/,
        /Bahasa Inggris kelas 3–6/,
        /IPAS mulai kelas 3/
      ]
    ) expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByText("Kurikulum Merdeka · Kelas 1–6")).toBeNull()
    expect(screen.queryByText(/Kelas 1–6 · Sesuai Kurikulum Merdeka/)).toBeNull()
    const links = screen.getAllByRole("link", { name: "Kebijakan privasi" })
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/privacy", "/privacy"])
  })

  it("shows the sample sheet first on a phone with each choice letter once", async () => {
    const { container } = await open()
    const sample = await screen.findByRole("article", { name: "Contoh lembar ujian" })
    expect(sample.querySelector("ol, [type='a']")).toBeNull()
    expect(sample.textContent).toContain("kalimat penjelas")
    expect(sample.textContent?.match(/a\./g)).toHaveLength(1)
    const aside = sample.closest("aside")!
    expect(aside).toHaveClass("order-first", "lg:order-none", "items-start", "lg:items-center", "lg:overflow-hidden")
    expect(aside).not.toHaveClass("hidden")
    expect(aside).not.toHaveClass("overflow-hidden")
    expect(shouldHydratePrerenderedRoot("/", "", container.textContent ?? "")).toBe(true)
  })

  it.each([["/dashboard", "", "LULUS KURIKULUM"], ["/", "?reason=session_expired", "LULUS KURIKULUM"], ["/", "", ""]])(
    "does not hydrate %s%s with content '%s'",
    (path, search, text) => expect(shouldHydratePrerenderedRoot(path, search, text)).toBe(false)
  )
})
