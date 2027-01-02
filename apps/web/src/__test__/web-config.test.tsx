import { ToastProvider } from "@teacher-exam/ui"
import { render, screen } from "@testing-library/react"
import { readdirSync, readFileSync } from "node:fs"
import { renderToString } from "react-dom/server"
import { expect, it } from "vitest"

const read = (path: string) => readFileSync(path, "utf8")

it("self-hosts Plus Jakarta Sans and keeps Tailwind ahead of shared UI CSS", () => {
  const appCss = read("src/app.css")
  expect(appCss).not.toContain("fonts.googleapis.com")
  expect(appCss).toContain("font-display: swap")
  expect(appCss).toContain("Plus Jakarta Sans")
  expect(appCss.split("\n").map((line) => line.trim()).find((line) => line.startsWith("@import"))).toBe(
    "@import \"tailwindcss\";"
  )
  expect(read("../../packages/ui/tailwind.css")).not.toContain("fonts.googleapis.com")
})

it("sets HSTS, CSP, frame denial and nosniff in Caddy", () => {
  const caddy = read("Caddyfile")
  for (const header of ["Strict-Transport-Security", "Content-Security-Policy", "X-Frame-Options"]) {
    expect(caddy).toContain(header)
  }
  expect(caddy).toContain("X-Content-Type-Options")
  expect(caddy).toContain("nosniff")
})

it("caches hashed Worker assets and revalidates unhashed ones", () => {
  const rules = new Map<string, Array<string>>()
  let current: Array<string> = []
  for (const line of read("public/_headers").split("\n").map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith("/")) rules.set(line, current = [])
    else current.push(line)
  }
  expect(rules.get("/assets/*")).toEqual(["Cache-Control: public, max-age=31536000, immutable"])
  for (const name of readdirSync("public/assets")) {
    expect(rules.get(`/assets/${name}`)).toEqual([
      "! Cache-Control",
      "Cache-Control: public, max-age=0, must-revalidate"
    ])
  }
})

it("mounts the toast region only in the browser", async () => {
  const tree = (
    <ToastProvider>
      <p>Anak</p>
    </ToastProvider>
  )
  const html = renderToString(tree)
  expect(html).toContain("Anak")
  expect(html).not.toContain("Notifikasi")
  render(tree)
  expect(await screen.findByRole("region", { name: "Notifikasi" })).toBeTruthy()
})
