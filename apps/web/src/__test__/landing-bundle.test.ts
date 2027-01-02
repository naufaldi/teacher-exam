import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"

const webRoot = process.cwd()
const assetsDir = join(webRoot, "dist/assets")

const jsChunks = () => readdirSync(assetsDir).filter((name) => name.endsWith(".js"))
const readChunk = (name: string) => readFileSync(join(assetsDir, name), "utf8")

function entryChunk(): string {
  const indexHtml = readFileSync(join(webRoot, "dist/index.html"), "utf8")
  return indexHtml.match(/src="\/assets\/([^"]+\.js)"/)?.[1] ?? ""
}

function staticClosure(roots: ReadonlyArray<string>): Set<string> {
  const seen = new Set<string>()
  const queue = [...roots]
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    if (seen.has(name)) continue
    seen.add(name)
    for (const match of readChunk(name).matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) {
      queue.push(match[1] ?? "")
    }
  }
  return seen
}

describe("phone landing bundle", () => {
  it("turns on route code splitting in the Vite config", () => {
    const config = readFileSync(join(webRoot, "vite.config.ts"), "utf8")
    expect(config).toContain("autoCodeSplitting: true")
  })

  it("uses the encoders shipped by caddy:alpine and a short HTML cache", () => {
    const caddy = readFileSync(join(webRoot, "Caddyfile"), "utf8")
    expect(caddy).toContain("encode gzip zstd")
    expect(caddy).not.toMatch(/\bbr\b/)
    expect(caddy).toMatch(/max-age=60/)
  })

  it("builds more than one JS file and keeps the entry at or below 200 kB gzip", () => {
    const assets = jsChunks()
    expect(assets.length).toBeGreaterThan(1)
    const entry = entryChunk()
    expect(entry).toBeTruthy()
    const entryGzip = [...staticClosure([entry])].reduce((total, name) => total + gzipSync(readChunk(name)).length, 0)
    expect(entryGzip).toBeLessThanOrEqual(200_000)
    const entrySource = readChunk(entry)
    expect(entrySource.includes("import(") || assets.length > 2).toBe(true)
    expect(entrySource).not.toContain("Download the React DevTools")
  })

  it.each(["_auth.dashboard", "_auth.history"])("keeps KaTeX out of the initial %s chunks", (route) => {
    const roots = jsChunks().filter((name) => name.startsWith(`${route}-`))
    expect(roots.length).toBeGreaterThan(0)
    const katex = jsChunks().filter((name) => readChunk(name).includes("KaTeX parse error"))
    expect(katex.length).toBeGreaterThan(0)
    expect([...staticClosure(roots)].filter((name) => katex.includes(name))).toEqual([])
  })

  it("ships Sentry without replay and feedback", () => {
    const sentry = jsChunks().map((name) => readChunk(name)).filter((source) => source.includes("__SENTRY__"))
    expect(sentry.length).toBeGreaterThan(0)
    for (const source of sentry) {
      expect(source.includes("sentryReplaySession")).toBe(false)
      expect(source.includes("sentry-feedback")).toBe(false)
    }
  })

  it("prerenders the landing sample into the HTML shell", () => {
    const indexHtml = readFileSync(join(webRoot, "dist/index.html"), "utf8")
    expect(indexHtml).toContain("LULUS KURIKULUM")
    expect(indexHtml).toContain("Buat Soal Ujian Sekolah")
    expect(indexHtml).not.toContain("modulepreload")
    const cssAt = indexHtml.indexOf("rel=\"stylesheet\"")
    const scriptAt = indexHtml.indexOf("type=\"module\"")
    expect(cssAt).toBeGreaterThan(-1)
    expect(cssAt).toBeLessThan(scriptAt)
  })

  it("hydrates a prerendered landing instead of replacing it", () => {
    const main = readFileSync(join(webRoot, "src/main.tsx"), "utf8")
    const shell = readFileSync(join(webRoot, "index.html"), "utf8")
    expect(main).toContain("hydrateRoot")
    expect(main).toContain("shouldHydratePrerenderedRoot")
    expect(main).toContain("manifest: undefined")
    expect(shell).toContain("path === \"/\"")
  })
})
