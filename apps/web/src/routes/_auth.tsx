import { createFileRoute, Link, Outlet, redirect } from "@tanstack/react-router"
import { Button } from "@teacher-exam/ui"
import { HelpCircle, LogOut } from "lucide-react"
import { useEffect, useState } from "react"
import { setUnauthorizedHandler } from "../lib/api"
import { signOut } from "../lib/auth-client"
import { getSessionForRoute } from "../lib/session-cache"
import { useThrottle } from "../lib/use-throttle"

const NAV_LINKS = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/history", label: "Riwayat" },
  { to: "/bank-soal", label: "Bank Soal" },
  { to: "/templates", label: "Template" },
  { to: "/generate", label: "Generate" },
  { to: "/kelas", label: "Kelas" },
  { to: "/analytics", label: "Analitik" }
] as const

type RouteUser = {
  id: string
  name: string
  username?: string
  email: string
  image?: string | null
  profileCompleted?: boolean
  role?: string
}

export const Route = createFileRoute("/_auth")({
  beforeLoad: async ({ location }) => {
    const session = await getSessionForRoute(location.pathname)
    const user = session?.data?.user as RouteUser | undefined
    if (!user) {
      if (location.pathname === "/admin") throw redirect({ to: "/masuk-admin" })
      throw redirect({ to: "/", search: { reason: "session_expired" } })
    }

    if (user.profileCompleted === false && location.pathname !== "/onboarding") {
      throw redirect({ to: "/onboarding" })
    }

    return { user }
  },
  component: AuthLayout
})

/** Signs out and hard-redirects so the cleared cookie is observed past the in-memory session cache. */
async function signOutTo(href: string) {
  try {
    await signOut()
  } finally {
    window.location.replace(href)
  }
}

function AuthLayout() {
  const { user } = Route.useRouteContext()
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  const initials = user.name
    .split(" ")
    .slice(0, 2)
    .map((n) => n.charAt(0).toUpperCase())
    .join("")

  useEffect(() => {
    setUnauthorizedHandler(() => void signOutTo("/?reason=session_expired"))
    return () => setUnauthorizedHandler(null)
  }, [])

  const handleLogout = useThrottle(async () => {
    if (isLoggingOut) return
    setIsLoggingOut(true)
    await signOutTo("/")
  })

  return (
    <div data-print-app-shell className="min-h-screen bg-bg-app">
      <nav className="sticky top-0 z-10 bg-bg-surface border-b border-border-default shadow-xs h-[56px]">
        <div className="max-w-[var(--container-app)] mx-auto px-6 h-full flex items-center">
          <Link to="/dashboard" preload="intent" className="flex items-center gap-2.5 shrink-0">
            <img
              src="/assets/logo-mark.svg"
              alt=""
              className="w-7 h-7"
            />
            <span className="font-extrabold text-[17px] tracking-[-0.01em] text-text-primary">
              Ujian <span className="text-primary-600">Sekolah</span>
            </span>
          </Link>

          <div className="hidden md:flex items-center gap-1 ml-5">
            {NAV_LINKS.map(({ label, to }) => (
              <Link
                key={to}
                to={to}
                preload="intent"
                className="px-3 py-2 text-body-sm font-medium text-text-tertiary rounded-sm transition-colors duration-[120ms] hover:bg-kertas-100 hover:text-text-primary"
                activeProps={{
                  className: "bg-primary-50 text-primary-700 font-semibold"
                }}
              >
                {label}
              </Link>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Bantuan" asChild>
              <a href="/help/notasi-matematika" target="_blank" rel="noopener noreferrer">
                <HelpCircle size={18} />
              </a>
            </Button>

            <Link
              to="/profile"
              preload="intent"
              className="flex items-center gap-2.5 py-1 pl-3 pr-1.5 border border-border-default rounded-pill bg-bg-surface text-body-sm font-medium hover:border-kertas-300 hover:bg-kertas-50 transition-colors duration-[120ms]"
            >
              <span
                className={user.role === "super_admin" ? "hidden text-text-primary sm:inline" : "text-text-primary"}
              >
                {user.name}
              </span>
              {user.image ?
                (
                  <img
                    src={user.image}
                    alt={user.name}
                    className="w-7 h-7 rounded-full object-cover"
                  />
                ) :
                (
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary-600 to-primary-800 flex items-center justify-center">
                    <span className="font-bold text-white text-[12px] tracking-wide">{initials}</span>
                  </div>
                )}
            </Link>

            {user.role === "super_admin" ?
              (
                <Link
                  to="/admin"
                  className="text-body-sm font-semibold text-primary-700 hover:text-primary-800 transition-colors duration-[120ms]"
                >
                  Admin
                </Link>
              ) :
              null}

            <Link
              to="/akun"
              preload="intent"
              className="text-body-sm text-text-tertiary hover:text-text-primary transition-colors duration-[120ms]"
            >
              Akun
            </Link>

            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              aria-label="Keluar"
              className="text-body-sm text-text-tertiary hover:text-text-primary flex items-center gap-1.5 transition-colors duration-[120ms] ml-1 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <LogOut size={16} aria-hidden="true" />
              <span className="hidden sm:inline" aria-hidden="true">Keluar</span>
            </button>
          </div>
        </div>
      </nav>

      <div data-print-app-content className="bg-bg-app min-h-[calc(100vh-56px)]">
        <main data-print-app-main className="max-w-[var(--container-app)] mx-auto py-8 px-6">
          <Outlet />
        </main>
        <footer className="max-w-[var(--container-app)] mx-auto px-6 pb-8 text-caption text-text-tertiary">
          <Link to="/privacy" className="hover:text-text-primary">
            Kebijakan privasi
          </Link>
        </footer>
      </div>
    </div>
  )
}
