import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import { injectSharePreview, sharePreviewFromExam } from "../share-preview.js"

const webRoot = join(process.cwd())

function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(join(webRoot, "public", file))
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function countMatches(text: string, needle: string): number {
  return text.split(needle).length - 1
}

describe("public preview files", () => {
  it("ships a landing description, an image, robots rules, and a sitemap", () => {
    const html = readFileSync(join(webRoot, "index.html"), "utf8")
    const robots = readFileSync(join(webRoot, "public/robots.txt"), "utf8")
    const sitemap = readFileSync(join(webRoot, "public/sitemap.xml"), "utf8")
    const image = readFileSync(join(webRoot, "public/og.png"))

    expect(html).toContain("name=\"description\"")
    expect(html.toLowerCase()).toContain("siap cetak")
    expect(html.toLowerCase()).toContain("sd")
    expect(html).toContain("property=\"og:image\"")
    expect(html).toContain("/og.png")
    expect(robots).toMatch(/User-agent:/)
    expect(robots).toMatch(/Allow:|Disallow:/)
    expect(robots).not.toContain("<div")
    expect(sitemap).toContain("https://ujian-sekolah.naufaldi.com/")
    expect(sitemap).toContain("https://ujian-sekolah.naufaldi.com/bank-soal-publik")
    expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
  })

  it("names the landing page url, type, locale, and canonical link", () => {
    const html = readFileSync(join(webRoot, "index.html"), "utf8")

    expect(html).toContain("property=\"og:url\" content=\"https://ujian-sekolah.naufaldi.com/\"")
    expect(html).toContain("property=\"og:type\" content=\"website\"")
    expect(html).toContain("property=\"og:locale\" content=\"id_ID\"")
    expect(html).toContain("rel=\"canonical\" href=\"https://ujian-sekolah.naufaldi.com/\"")
  })

  it("ships full social-preview metadata with an absolute image and alt text", () => {
    const html = readFileSync(join(webRoot, "index.html"), "utf8")

    expect(html).toContain("property=\"og:site_name\" content=\"Ujian Sekolah\"")
    expect(html).toContain("property=\"og:image\" content=\"https://ujian-sekolah.naufaldi.com/og.png\"")
    expect(html).toContain("property=\"og:image:type\" content=\"image/png\"")
    expect(html).toContain("property=\"og:image:width\" content=\"1200\"")
    expect(html).toContain("property=\"og:image:height\" content=\"630\"")
    expect(html).toContain("property=\"og:image:alt\" content=\"Ujian Sekolah — lembar ujian SD siap cetak\"")
    expect(html).toContain("name=\"twitter:card\" content=\"summary_large_image\"")
    expect(html).toContain("name=\"twitter:title\" content=\"Ujian Sekolah — Generator Soal\"")
    expect(html).toContain(
      "name=\"twitter:description\" content=\"Lembar ujian siap cetak untuk SD. Susun soal Kurikulum Merdeka kelas 1–6 dan unduh PDF.\""
    )
    expect(html).toContain("name=\"twitter:image\" content=\"https://ujian-sekolah.naufaldi.com/og.png\"")
    expect(html).toContain("name=\"twitter:image:alt\" content=\"Ujian Sekolah — lembar ujian SD siap cetak\"")
    expect(html).toContain("name=\"theme-color\" content=\"#FBF7F1\"")
    expect(pngSize("og.png")).toEqual({ width: 1200, height: 630 })
  })

  it("ships browser and mobile icon variants plus a manifest", () => {
    const html = readFileSync(join(webRoot, "index.html"), "utf8")
    const manifest = JSON.parse(readFileSync(join(webRoot, "public/manifest.webmanifest"), "utf8")) as {
      name: string
      short_name: string
      lang: string
      start_url: string
      theme_color: string
      background_color: string
      icons: Array<{ src: string; sizes: string; type: string }>
    }
    const ico = readFileSync(join(webRoot, "public/favicon.ico"))

    expect(html).toContain("rel=\"icon\" type=\"image/svg+xml\" sizes=\"any\" href=\"/favicon.svg\"")
    expect(html).toContain("rel=\"icon\" type=\"image/png\" sizes=\"32x32\" href=\"/favicon-32x32.png\"")
    expect(html).toContain("rel=\"shortcut icon\" href=\"/favicon.ico\"")
    expect(html).toContain("rel=\"apple-touch-icon\" sizes=\"180x180\" href=\"/apple-touch-icon.png\"")
    expect(html).toContain("rel=\"manifest\" href=\"/manifest.webmanifest\"")
    expect(pngSize("favicon-32x32.png")).toEqual({ width: 32, height: 32 })
    expect(pngSize("apple-touch-icon.png")).toEqual({ width: 180, height: 180 })
    expect(pngSize("android-chrome-192x192.png")).toEqual({ width: 192, height: 192 })
    expect(pngSize("android-chrome-512x512.png")).toEqual({ width: 512, height: 512 })
    expect(ico.subarray(0, 4).toString("hex")).toBe("00000100")
    expect(ico.readUInt16LE(2)).toBe(1)
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(3)

    expect(manifest.name).toBe("Ujian Sekolah")
    expect(manifest.short_name).toBe("Ujian Sekolah")
    expect(manifest.lang).toBe("id")
    expect(manifest.start_url).toBe("/")
    expect(manifest.theme_color).toBe("#FBF7F1")
    expect(manifest.background_color).toBe("#FBF7F1")
    expect(manifest.icons).toContainEqual({ src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" })
    expect(manifest.icons).toContainEqual({ src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" })
  })

  it("embeds truthful structured data and an AI-readable public summary", () => {
    const html = readFileSync(join(webRoot, "index.html"), "utf8")
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
    expect(match).not.toBeNull()
    const data = JSON.parse(match?.[1] ?? "") as {
      "@graph": Array<Record<string, unknown>>
    }
    const graph = data["@graph"]
    const website = graph.find((node) => node["@type"] === "WebSite")
    const application = graph.find((node) => node["@type"] === "WebApplication")
    expect(website?.["name"]).toBe("Ujian Sekolah")
    expect(website?.["url"]).toBe("https://ujian-sekolah.naufaldi.com/")
    expect(website?.["inLanguage"]).toBe("id-ID")
    expect(application?.["name"]).toBe("Ujian Sekolah")
    expect(application?.["url"]).toBe("https://ujian-sekolah.naufaldi.com/")
    expect(application?.["applicationCategory"]).toBe("EducationApplication")
    expect(JSON.stringify(data)).not.toContain("aggregateRating")
    expect(JSON.stringify(data)).not.toContain("\"offers\"")

    const llms = readFileSync(join(webRoot, "public/llms.txt"), "utf8")
    expect(llms).toContain("# Ujian Sekolah")
    expect(llms).toContain("https://ujian-sekolah.naufaldi.com/bank-soal-publik")
    expect(llms).toContain("Kurikulum Merdeka")
    expect(llms).toContain("kelas 1–6")
  })

  it("keeps private routes out of robots and the sitemap while allowing public pages", () => {
    const robots = readFileSync(join(webRoot, "public/robots.txt"), "utf8")
    const sitemap = readFileSync(join(webRoot, "public/sitemap.xml"), "utf8")

    for (
      const path of [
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
        "/correction/",
        "/help/",
        "/bank-soal",
        "/ujian-online/",
        "/ujian/",
        "/masuk-admin",
        "/api/"
      ]
    ) {
      expect(robots).toContain(`Disallow: ${path}`)
    }
    expect(robots).toContain("Allow: /bank-soal-publik")
    expect(robots).toContain("Allow: /share/")
    expect(robots).not.toContain("Disallow: /bank-soal-publik")
    expect(robots).not.toContain("Disallow: /share/")
    expect(sitemap).not.toContain("/dashboard")
    expect(sitemap).not.toContain("/ujian/")
    expect(sitemap).not.toContain("/share/")
    expect(countMatches(sitemap.trim(), "<url>")).toBe(2)
  })
})

describe("sharePreviewFromExam", () => {
  it("builds a title, description, and image for a shared sheet", () => {
    const meta = sharePreviewFromExam({
      title: "Ulangan Narasi",
      subjectLabel: "Bahasa Indonesia",
      grade: 4,
      origin: "https://ujian-sekolah.naufaldi.com/",
      slug: "share-abc"
    })

    expect(meta.title).toBe("Ulangan Narasi")
    expect(meta.description).toContain("Ulangan Narasi")
    expect(meta.description).toContain("Bahasa Indonesia")
    expect(meta.description).toContain("Kelas 4 SD")
    expect(meta.description.toLowerCase()).toContain("siap cetak")
    expect(meta.imageUrl).toBe("https://ujian-sekolah.naufaldi.com/og.png")
    expect(meta.pageUrl).toBe("https://ujian-sekolah.naufaldi.com/")
    expect(meta.pageUrl).not.toContain("share-abc")
  })
})

describe("injectSharePreview", () => {
  it("puts the shared sheet title, description, and image in the html head", () => {
    const html = injectSharePreview(
      "<!doctype html><html><head><title>Ujian Sekolah — Generator Soal</title></head><body><div id=\"root\"></div></body></html>",
      {
        title: "Ulangan Narasi",
        description: "Ulangan Narasi. Bahasa Indonesia Kelas 4 SD. Lembar ujian siap cetak.",
        imageUrl: "https://ujian-sekolah.naufaldi.com/og.png",
        pageUrl: "https://ujian-sekolah.naufaldi.com/share/share-abc"
      }
    )

    expect(html).toContain("<title>Ulangan Narasi</title>")
    expect(html).toContain("property=\"og:title\" content=\"Ulangan Narasi\"")
    expect(html).toContain(
      "name=\"description\" content=\"Ulangan Narasi. Bahasa Indonesia Kelas 4 SD. Lembar ujian siap cetak.\""
    )
    expect(html).toContain("property=\"og:image\" content=\"https://ujian-sekolah.naufaldi.com/og.png\"")
    expect(html).toContain("<div id=\"root\"></div>")
    expect(html).not.toContain("Ujian Sekolah — Generator Soal")
  })

  it("replaces the landing url with the home url, type, locale, and canonical link", () => {
    const html = injectSharePreview(
      [
        "<!doctype html><html><head>",
        "<title>Ujian Sekolah — Generator Soal</title>",
        "<meta property=\"og:url\" content=\"https://ujian-sekolah.naufaldi.com/\" />",
        "<link rel=\"canonical\" href=\"https://ujian-sekolah.naufaldi.com/\" />",
        "</head><body><div id=\"root\"></div></body></html>"
      ].join(""),
      {
        title: "Ulangan Narasi",
        description: "Ulangan Narasi. Bahasa Indonesia Kelas 4 SD. Lembar ujian siap cetak.",
        imageUrl: "https://ujian-sekolah.naufaldi.com/og.png",
        pageUrl: "https://ujian-sekolah.naufaldi.com/"
      }
    )

    expect(html).toContain("property=\"og:url\" content=\"https://ujian-sekolah.naufaldi.com/\"")
    expect(html).toContain("property=\"og:type\" content=\"website\"")
    expect(html).toContain("property=\"og:locale\" content=\"id_ID\"")
    expect(html).toContain("rel=\"canonical\" href=\"https://ujian-sekolah.naufaldi.com/\"")
    expect(html.match(/property="og:url"/g)).toHaveLength(1)
    expect(html.match(/property="og:type"/g)).toHaveLength(1)
    expect(html.match(/rel="canonical"/g)).toHaveLength(1)
    expect(html).not.toContain("share-abc")
  })

  it("injects twitter and og image detail tags exactly once", () => {
    const html = injectSharePreview(
      [
        "<!doctype html><html><head>",
        "<title>Ujian Sekolah — Generator Soal</title>",
        "<meta name=\"twitter:title\" content=\"Ujian Sekolah — Generator Soal\" />",
        "<meta property=\"og:image:alt\" content=\"Ujian Sekolah — lembar ujian SD siap cetak\" />",
        "</head><body><div id=\"root\"></div></body></html>"
      ].join(""),
      {
        title: "Ulangan Narasi",
        description: "Ulangan Narasi. Bahasa Indonesia Kelas 4 SD. Lembar ujian siap cetak.",
        imageUrl: "https://ujian-sekolah.naufaldi.com/og.png",
        pageUrl: "https://ujian-sekolah.naufaldi.com/share/share-abc"
      }
    )

    expect(html).toContain("name=\"twitter:title\" content=\"Ulangan Narasi\"")
    expect(html).toContain(
      "name=\"twitter:description\" content=\"Ulangan Narasi. Bahasa Indonesia Kelas 4 SD. Lembar ujian siap cetak.\""
    )
    expect(html).toContain("name=\"twitter:image\" content=\"https://ujian-sekolah.naufaldi.com/og.png\"")
    expect(html).toContain("name=\"twitter:image:alt\"")
    expect(html).toContain("property=\"og:image:alt\"")
    expect(html).toContain("property=\"og:image:width\" content=\"1200\"")
    expect(html).toContain("property=\"og:image:height\" content=\"630\"")
    expect(html).toContain("property=\"og:site_name\" content=\"Ujian Sekolah\"")
    expect(html).toContain("property=\"og:image:type\" content=\"image/png\"")
    expect(countMatches(html, "property=\"og:image\"")).toBe(1)
    expect(countMatches(html, "property=\"og:image:type\"")).toBe(1)
    expect(countMatches(html, "name=\"twitter:title\"")).toBe(1)
  })

  it("keeps a sentinel share slug out of the real shell head while keeping exam preview text", () => {
    const shell = readFileSync(join(webRoot, "index.html"), "utf8")
    const meta = sharePreviewFromExam({
      title: "Ulangan Narasi",
      subjectLabel: "Bahasa Indonesia",
      grade: 4,
      origin: "https://ujian-sekolah.naufaldi.com",
      slug: "SENTINEL-123"
    })
    const html = injectSharePreview(shell, meta)

    expect(html).not.toContain("SENTINEL-123")
    expect(html).toContain("property=\"og:title\" content=\"Ulangan Narasi\"")
    expect(html).toContain("property=\"og:url\" content=\"https://ujian-sekolah.naufaldi.com/\"")
    expect(html).toContain("rel=\"canonical\" href=\"https://ujian-sekolah.naufaldi.com/\"")
    for (
      const tag of [
        "property=\"og:title\"",
        "property=\"og:description\"",
        "property=\"og:image\"",
        "property=\"og:image:type\"",
        "property=\"og:image:width\"",
        "property=\"og:image:height\"",
        "property=\"og:image:alt\"",
        "property=\"og:site_name\"",
        "property=\"og:url\"",
        "property=\"og:type\"",
        "property=\"og:locale\"",
        "name=\"description\"",
        "name=\"twitter:card\"",
        "name=\"twitter:title\"",
        "name=\"twitter:description\"",
        "name=\"twitter:image\"",
        "name=\"twitter:image:alt\"",
        "rel=\"canonical\""
      ]
    ) {
      expect(countMatches(html, tag), tag).toBe(1)
    }
  })
})
