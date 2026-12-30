const NOINDEX = "noindex, nofollow"

// First path segments of the signed-in teacher area (routes/_auth.*) plus
// token-bearing or credential surfaces that must stay out of search indexes.
const PRIVATE_FIRST_SEGMENTS = new Set([
  "admin",
  "akun",
  "analytics",
  "bank-soal",
  "correction",
  "dashboard",
  "generate",
  "help",
  "history",
  "kelas",
  "onboarding",
  "preview",
  "profile",
  "review",
  "templates",
  "ujian-online",
  "ujian",
  "masuk-admin",
  "api"
])

export function robotsMetaForPath(pathname: string): string | null {
  const firstSegment = pathname.split("/").filter((part) => part !== "")[0] ?? ""
  return PRIVATE_FIRST_SEGMENTS.has(firstSegment) ? NOINDEX : null
}

export function syncRobotsMeta(pathname: string): void {
  const content = robotsMetaForPath(pathname)
  const existing = document.head.querySelector("meta[name=\"robots\"]")
  if (content === null) {
    existing?.remove()
    return
  }
  if (existing !== null) {
    existing.setAttribute("content", content)
    return
  }
  const meta = document.createElement("meta")
  meta.setAttribute("name", "robots")
  meta.setAttribute("content", content)
  document.head.append(meta)
}
