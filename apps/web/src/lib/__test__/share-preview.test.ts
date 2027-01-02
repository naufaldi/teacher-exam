import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, describe, expect, it } from "vitest"
import { resolvePreviewOrigin } from "../preview-origin.js"
import { robotsMetaForPath, syncRobotsMeta } from "../robots-meta.js"
import {
  applyDocumentPreview,
  injectSharePreview,
  previewSubjectLabel,
  sharePreviewFromExam
} from "../share-preview.js"

const ORIGIN = "https://ujian-sekolah.naufaldi.com"
const ALT = "Ujian Sekolah — lembar ujian SD siap cetak"
const PRIVATE = [
  "/dashboard",
  "/generate",
  "/review",
  "/history",
  "/kelas",
  "/analytics",
  "/templates",
  "/profile",
  "/akun",
  "/admin",
  "/onboarding",
  "/preview",
  "/bank-soal",
  "/masuk-admin",
  "/correction/",
  "/help/",
  "/ujian-online/",
  "/ujian/",
  "/api/"
]

const bytes = (file: string) => readFileSync(join(process.cwd(), file))
const read = (file: string) => bytes(file).toString("utf8")
const shell = read("index.html")
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html")

/** Every preview tag in the head; duplicates stay in the list. */
const previewTags = (doc: Document) =>
  Array.from(doc.head.querySelectorAll("meta[name], meta[property], link[rel=canonical]"))
    .map((tag) => [
      tag.getAttribute("property") ?? tag.getAttribute("name") ?? "canonical",
      tag.getAttribute("content") ?? tag.getAttribute("href")
    ])
    .filter(([key]) => key !== "viewport" && key !== "theme-color")
    .sort()

const expectedTags = (title: string, description: string) => {
  const image = `${ORIGIN}/og.png`
  return Object.entries({
    description,
    "og:title": title,
    "og:description": description,
    "og:image": image,
    "og:image:type": "image/png",
    "og:image:width": "1200",
    "og:image:height": "630",
    "og:image:alt": ALT,
    "og:site_name": "Ujian Sekolah",
    "og:url": `${ORIGIN}/`,
    "og:type": "website",
    "og:locale": "id_ID",
    "canonical": `${ORIGIN}/`,
    "twitter:card": "summary_large_image",
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": image,
    "twitter:image:alt": ALT
  }).sort()
}

const description = "Ulangan Narasi. Bahasa Indonesia Kelas 4 SD. Lembar ujian siap cetak."
const meta = sharePreviewFromExam({
  title: "Ulangan Narasi",
  subjectLabel: "Bahasa Indonesia",
  grade: 4,
  origin: `${ORIGIN}/`,
  slug: "SENTINEL-123"
})

beforeEach(() => {
  document.head.innerHTML = ""
})

describe("share preview", () => {
  it("replaces the landing tags once and keeps the share slug out", () => {
    const html = injectSharePreview(shell, meta)
    const doc = parse(html)
    expect(doc.title).toBe("Ulangan Narasi")
    expect(previewTags(doc)).toEqual(expectedTags("Ulangan Narasi", description))
    expect(html).toContain("<div id=\"root\"></div>")
    expect(html).not.toContain("SENTINEL-123")
  })

  it("escapes markup in the title", () => {
    const html = injectSharePreview(shell, { ...meta, title: "\"><b>&" })
    expect(html).toContain("<title>&quot;&gt;&lt;b&gt;&amp;</title>")
  })

  it("applies the same tags in the browser", () => {
    applyDocumentPreview({ ...meta, title: "Lama" })
    applyDocumentPreview(meta)
    expect(document.title).toBe("Ulangan Narasi")
    expect(previewTags(document)).toEqual(expectedTags("Ulangan Narasi", description))
  })

  it.each([
    ["ipas", " Sains ", "Sains"],
    ["ipas", null, "IPAS"],
    ["lain", "", "lain"],
    [null, null, "Mata Pelajaran"]
  ])("labels subject %s / %s as %s", (subject, label, expected) => {
    expect(previewSubjectLabel(subject, label)).toBe(expected)
  })

  it.each([["https://contoh.test/", "https://contoh.test"], [undefined, ORIGIN]])(
    "uses the configured origin %s and ignores Host headers",
    (publicOrigin, expected) => {
      expect(resolvePreviewOrigin({ publicOrigin, forwardedHost: "evil.example", host: "attacker.test" }))
        .toBe(expected)
    }
  )
})

describe("crawler access", () => {
  it("keeps private routes out of search and allows public pages", () => {
    const robots = read("public/robots.txt")
    for (const path of PRIVATE) {
      expect(robots).toContain(`Disallow: ${path}\n`)
      expect(robotsMetaForPath(path)).toBe("noindex, nofollow")
    }
    for (const path of ["/", "/bank-soal-publik", "/privacy", "/kebijakan-privasi", "/share/"]) {
      expect(robotsMetaForPath(path)).toBeNull()
      expect(robots).not.toContain(`Disallow: ${path}\n`)
    }
    expect(robots).toMatch(/Allow: \/bank-soal-publik\nAllow: \/share\//)
    const urls = Array.from(read("public/sitemap.xml").matchAll(/<loc>(.*)<\/loc>/g), (match) => match[1])
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/bank-soal-publik`])
  })

  it("adds noindex on private paths and removes it on public ones", () => {
    const robots = () => document.head.querySelectorAll("meta[name=\"robots\"]")
    syncRobotsMeta("/dashboard")
    syncRobotsMeta("/ujian/KODE123")
    expect(robots()).toHaveLength(1)
    expect(robots()[0]).toHaveAttribute("content", "noindex, nofollow")
    syncRobotsMeta("/")
    expect(robots()).toHaveLength(0)
  })
})

describe("public landing files", () => {
  it("ships preview tags, icons and truthful structured data", () => {
    const doc = parse(shell)
    expect(doc.title).toBe("Ujian Sekolah — Generator Soal")
    expect(previewTags(doc)).toEqual(expectedTags(
      "Ujian Sekolah — Generator Soal",
      "Lembar ujian siap cetak untuk SD. Susun soal Kurikulum Merdeka kelas 1–6 dan unduh PDF."
    ))
    expect(shell).toContain("name=\"theme-color\" content=\"#FBF7F1\"")
    for (
      const link of [
        "rel=\"icon\" type=\"image/svg+xml\" sizes=\"any\" href=\"/favicon.svg\"",
        "rel=\"icon\" type=\"image/png\" sizes=\"32x32\" href=\"/favicon-32x32.png\"",
        "rel=\"shortcut icon\" href=\"/favicon.ico\"",
        "rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"/apple-touch-icon.png\"",
        "rel=\"manifest\" href=\"/manifest.webmanifest\""
      ]
    ) expect(shell).toContain(link)

    const json = doc.querySelector("script[type=\"application/ld+json\"]")!.textContent!
    const site = { name: "Ujian Sekolah", url: `${ORIGIN}/` }
    expect(JSON.parse(json)["@graph"]).toMatchObject([
      { "@type": "WebSite", ...site, inLanguage: "id-ID" },
      { "@type": "WebApplication", ...site, applicationCategory: "EducationApplication" }
    ])
    expect(json).not.toMatch(/aggregateRating|"offers"/)
    const llms = read("public/llms.txt")
    for (const text of ["# Ujian Sekolah", `${ORIGIN}/bank-soal-publik`, "Kurikulum Merdeka", "kelas 1–6"]) {
      expect(llms).toContain(text)
    }
  })

  it.each([
    ["og.png", 1200, 630],
    ["favicon-32x32.png", 32, 32],
    ["apple-touch-icon.png", 180, 180],
    ["android-chrome-192x192.png", 192, 192],
    ["android-chrome-512x512.png", 512, 512]
  ])("ships %s at %ix%i", (file, width, height) => {
    const png = bytes(`public/${file}`)
    expect([png.subarray(0, 8).toString("hex"), png.readUInt32BE(16), png.readUInt32BE(20)])
      .toEqual(["89504e470d0a1a0a", width, height])
  })

  it("ships a multi-size favicon and a manifest", () => {
    const ico = bytes("public/favicon.ico")
    expect(ico.subarray(0, 4).toString("hex")).toBe("00000100")
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(3)
    const icon = (size: number) => ({
      src: `/android-chrome-${size}x${size}.png`,
      sizes: `${size}x${size}`,
      type: "image/png"
    })
    expect(JSON.parse(read("public/manifest.webmanifest"))).toMatchObject({
      name: "Ujian Sekolah",
      short_name: "Ujian Sekolah",
      lang: "id",
      start_url: "/",
      theme_color: "#FBF7F1",
      background_color: "#FBF7F1",
      icons: [icon(192), icon(512)]
    })
  })
})
