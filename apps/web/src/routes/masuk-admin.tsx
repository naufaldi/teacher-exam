import { createFileRoute, isRedirect, Link, redirect } from "@tanstack/react-router"
import { Button, Input, Label } from "@teacher-exam/ui"
import { Match } from "effect"
import { AlertCircle, ShieldCheck } from "lucide-react"
import { type FormEvent, useState } from "react"
import { getSession, signIn } from "../lib/auth-client"

export const Route = createFileRoute("/masuk-admin")({
  beforeLoad: async () => {
    try {
      const session = await getSession({ query: { disableCookieCache: true } })
      const user = session?.data?.user as { role?: string } | undefined
      if (user?.role === "super_admin") throw redirect({ to: "/admin" })
    } catch (e) {
      if (isRedirect(e)) throw e
    }
  },
  component: AdminSignInPage
})

type FormState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Submitting" }
  | { readonly _tag: "Failed"; readonly message: string }

function failureMessage(status: number | undefined): string {
  return Match.value(status).pipe(
    Match.when(401, () => "Email atau kata sandi salah."),
    Match.when(429, () => "Terlalu banyak percobaan. Tunggu beberapa menit, lalu coba lagi."),
    Match.orElse(() => "Belum bisa masuk. Periksa koneksi, lalu coba lagi.")
  )
}

function AdminSignInPage() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [state, setState] = useState<FormState>({ _tag: "Idle" })
  const submitting = state._tag === "Submitting"

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setState({ _tag: "Submitting" })
    void signIn.email({ email: email.trim(), password }).then(
      (result) => {
        if (result.error) {
          setPassword("")
          setState({ _tag: "Failed", message: failureMessage(result.error.status) })
          return
        }
        window.location.assign("/admin")
      },
      () => setState({ _tag: "Failed", message: failureMessage(undefined) })
    )
  }

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-bg-app px-4 py-12">
      <div className="w-full max-w-[400px]">
        <div className="rounded-md border border-border-default bg-bg-surface p-6 shadow-xs sm:p-8">
          <div className="flex items-center gap-2 text-primary-700">
            <ShieldCheck size={20} aria-hidden="true" />
            <span className="text-caption font-semibold uppercase tracking-[0.08em]">Super admin</span>
          </div>
          <h1 className="mt-3 text-h2 font-bold text-text-primary">Masuk admin</h1>
          <p className="mt-1 text-body-sm text-text-tertiary">
            Pakai email dan kata sandi admin. Akun Google guru tidak bisa membuka panel admin.
          </p>

          <form className="mt-6 flex flex-col gap-4" onSubmit={handleSubmit}>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="admin-email">Email</Label>
              <Input
                id="admin-email"
                name="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="admin-password">Kata sandi</Label>
              <Input
                id="admin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>

            {state._tag === "Failed" ?
              (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-sm border border-danger-border bg-danger-bg px-3 py-2 text-body-sm text-danger-fg"
                >
                  <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{state.message}</span>
                </p>
              ) :
              null}

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Memeriksa…" : "Masuk"}
            </Button>
          </form>
        </div>

        <p className="mt-4 text-center text-body-sm text-text-tertiary">
          Guru?{" "}
          <Link to="/" className="font-medium text-primary-700 hover:text-primary-800">
            Kembali ke halaman masuk guru
          </Link>
        </p>
      </div>
    </main>
  )
}
