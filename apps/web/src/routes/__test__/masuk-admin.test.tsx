import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { apiError, button, click, deferred, fill, offline, renderRoute } from "../../__test__/render-route.js"
import { Route } from "../masuk-admin"

const SIGN_IN = "POST /api/auth/sign-in/email"
const SESSION = "GET /api/auth/get-session"
const credentials = { email: "admin@synthetic.test", password: "synthetic-admin-pass-phrase" }
const signedIn = { user: { id: "admin", role: "super_admin" }, session: { id: "s1" } }

async function submit(reply: unknown) {
  const view = await renderRoute(Route, "/masuk-admin", { [SESSION]: null, [SIGN_IN]: reply })
  const assign = vi.fn()
  vi.stubGlobal("location", { ...window.location, assign })
  fill("Email", credentials.email)
  fill("Kata sandi", credentials.password)
  await click("Masuk")
  return { ...view, assign }
}

describe("/masuk-admin", () => {
  it("signs in once with email and password and opens the admin panel", async () => {
    const pending = deferred()
    const { assign, sent } = await submit(pending.handler)
    expect(screen.getByLabelText("Email")).toHaveAttribute("autocomplete", "username")
    expect(screen.getByLabelText("Kata sandi")).toHaveAttribute("type", "password")
    expect(button("Memeriksa…")).toBeDisabled()
    fireEvent.submit(screen.getByLabelText("Email"))
    pending.resolve(signedIn)
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin"))
    expect(sent(SIGN_IN)).toEqual([credentials])
  })

  it.each([
    [apiError(401, "Invalid email or password"), "Email atau kata sandi salah.", ""],
    [apiError(429), "Terlalu banyak percobaan", ""],
    [offline, "Belum bisa masuk.", credentials.password]
  ])("explains a failed sign-in and keeps the email (%#)", async (reply, message, password) => {
    const { assign } = await submit(reply)
    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(screen.getByLabelText("Email")).toHaveValue(credentials.email)
    expect(screen.getByLabelText("Kata sandi")).toHaveValue(password)
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole("link", { name: /halaman masuk guru/i })).toHaveAttribute("href", "/")
  })

  it("sends an already signed-in super admin to the panel", async () => {
    const { router } = await renderRoute(Route, "/masuk-admin", { [SESSION]: signedIn })
    expect(router.state.location.pathname).toBe("/admin")
  })
})
