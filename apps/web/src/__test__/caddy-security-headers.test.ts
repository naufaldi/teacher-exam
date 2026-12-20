import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const caddyfile = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../Caddyfile"),
  "utf8"
)

describe("web Caddy security headers", () => {
  it("sets HSTS, CSP, frame denial, and nosniff", () => {
    expect(caddyfile).toContain("Strict-Transport-Security")
    expect(caddyfile).toContain("Content-Security-Policy")
    expect(caddyfile).toContain("X-Frame-Options")
    expect(caddyfile).toContain("X-Content-Type-Options")
    expect(caddyfile).toContain("nosniff")
  })
})
