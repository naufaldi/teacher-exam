import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Route } from "../masuk-admin"

const { assign, signInEmail } = vi.hoisted(() => ({ signInEmail: vi.fn(), assign: vi.fn() }))

vi.mock("../../lib/auth-client", () => ({
  getSession: vi.fn(),
  signIn: { email: signInEmail }
}))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: (to: unknown) => to,
  isRedirect: () => false,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>
}))

function renderPage() {
  const Component = (Route as unknown as { options: { component: () => ReactNode } }).options.component
  return render(<Component />)
}

async function submit(email: string, password: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText("Email"), email)
  await user.type(screen.getByLabelText("Kata sandi"), password)
  await user.click(screen.getByRole("button", { name: "Masuk" }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("location", { ...window.location, assign })
})

describe("/masuk-admin", () => {
  it("signs the super admin in with email and password and opens the admin panel", async () => {
    signInEmail.mockResolvedValue({ data: { user: { id: "admin" } }, error: null })
    renderPage()

    expect(screen.getByLabelText("Email")).toHaveAttribute("autocomplete", "username")
    expect(screen.getByLabelText("Kata sandi")).toHaveAttribute("type", "password")
    await submit("admin@synthetic.test", "synthetic-admin-pass-phrase")

    expect(signInEmail).toHaveBeenCalledWith({ email: "admin@synthetic.test", password: "synthetic-admin-pass-phrase" })
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin"))
  })

  it("says the email or password is wrong without saying which, and keeps the email", async () => {
    signInEmail.mockResolvedValue({ data: null, error: { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" } })
    renderPage()

    await submit("admin@synthetic.test", "wrong-password-0000")

    expect(await screen.findByRole("alert")).toHaveTextContent("Email atau kata sandi salah.")
    expect(screen.getByLabelText("Email")).toHaveValue("admin@synthetic.test")
    expect(screen.getByLabelText("Kata sandi")).toHaveValue("")
    expect(assign).not.toHaveBeenCalled()
  })

  it("tells the admin to wait when sign-in is rate limited", async () => {
    signInEmail.mockResolvedValue({ data: null, error: { status: 429, code: "RATE_LIMITED" } })
    renderPage()

    await submit("admin@synthetic.test", "wrong-password-0000")

    expect(await screen.findByRole("alert")).toHaveTextContent("Terlalu banyak percobaan")
  })

  it("does not submit twice while checking", async () => {
    let resolve: (value: unknown) => void = () => undefined
    signInEmail.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    renderPage()

    await submit("admin@synthetic.test", "synthetic-admin-pass-phrase")
    const button = screen.getByRole("button", { name: "Memeriksa…" })
    expect(button).toBeDisabled()
    await userEvent.setup().click(button)

    expect(signInEmail).toHaveBeenCalledTimes(1)
    resolve({ data: { user: { id: "admin" } }, error: null })
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin"))
  })

  it("points teachers back to Google sign-in", () => {
    renderPage()

    expect(screen.getByRole("link", { name: /halaman masuk guru/i })).toHaveAttribute("href", "/")
  })
})
