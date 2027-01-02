import { Either, Schema } from "effect"
import { describe, expect, test, vi } from "vitest"
import {
  rasterBytesLookValid,
  sanitizeStimulusSvg,
  SetSoalImageInputSchema,
  SOAL_IMAGE_UPLOAD_MAX_BYTES,
  soalImageHtml,
  SoalImageSchema,
  UploadSoalImageInputSchema
} from "../soal-image.js"

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
const SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#336699"/></svg>`

describe("SoalImageSchema", () => {
  test("decodes an svg stimulus and a generated png", () => {
    const svg = Schema.decodeUnknownEither(SoalImageSchema)({ source: "svg", svg: SVG })
    const png = Schema.decodeUnknownEither(SoalImageSchema)({
      source: "generated",
      mediaType: "image/png",
      dataBase64: PNG
    })
    expect(Either.isRight(svg)).toBe(true)
    expect(Either.isRight(png)).toBe(true)
    if (Either.isRight(svg)) expect(svg.right.source).toBe("svg")
    if (Either.isRight(png) && png.right.source === "generated") {
      expect(png.right.mediaType).toBe("image/png")
    }
  })

  test("rejects a raster image that claims to be svg", () => {
    const result = Schema.decodeUnknownEither(SoalImageSchema)({
      source: "svg",
      mediaType: "image/png",
      dataBase64: PNG
    })
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe("sanitizeStimulusSvg", () => {
  test("keeps the svg element from a fenced model reply", () => {
    const svg = sanitizeStimulusSvg("```svg\n" + SVG + "\n```")
    expect(svg).toBe(SVG)
  })

  test("rejects script and event handlers", () => {
    expect(sanitizeStimulusSvg(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)).toBeNull()
    expect(sanitizeStimulusSvg(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`)).toBeNull()
  })

  test("rejects onload and onerror when they are not preceded by whitespace", () => {
    expect(sanitizeStimulusSvg(`<svg/onload="alert(1)"></svg>`)).toBeNull()
    expect(sanitizeStimulusSvg(`<svg xmlns="http://www.w3.org/2000/svg"onload="alert(1)"></svg>`)).toBeNull()
    expect(sanitizeStimulusSvg(`<svg xmlns="http://www.w3.org/2000/svg"><img/onerror="alert(1)" src="x"></svg>`))
      .toBeNull()
    expect(soalImageHtml({ source: "svg", svg: `<svg/onload="alert(1)"></svg>` })).toBe("")
  })

  test("rejects SMIL, iframes, and style expressions", () => {
    expect(sanitizeStimulusSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="onmouseover" to="alert(1)"/></svg>`
    )).toBeNull()
    expect(sanitizeStimulusSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" values="javascript:alert(1)"/></svg>`
    )).toBeNull()
    expect(sanitizeStimulusSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><iframe src="https://evil.example/"></iframe></svg>`
    )).toBeNull()
    expect(sanitizeStimulusSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect style="width:expression(alert(1))"></rect></svg>`
    )).toBeNull()
  })

  test("rejects an external image href", () => {
    expect(sanitizeStimulusSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><image href="http://169.254.169.254/"/></svg>`
    )).toBeNull()
  })

  test("rejects a javascript url hidden in an entity", () => {
    expect(sanitizeStimulusSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="javascript&#58;alert(1)"></rect></svg>`
    )).toBeNull()
  })

  test("keeps a shape illustration", () => {
    const house =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 140" width="220" height="140"><rect width="220" height="90" fill="#87CEEB"/><polygon points="30,60 75,28 120,60" fill="#E76F51"/><circle cx="160" cy="78" r="22" fill="#2E7D32"/></svg>`
    expect(sanitizeStimulusSvg(house)).toBe(house)
  })
})

describe("soalImageHtml", () => {
  test("prints the svg in grayscale", () => {
    const html = soalImageHtml({ source: "svg", svg: SVG })
    expect(html).toContain("filter:grayscale(1)")
    expect(html).toContain("<rect")
    expect(html).not.toContain("```")
  })

  test("prints an uploaded png as a grayscale data url", () => {
    const html = soalImageHtml({ source: "upload", mediaType: "image/png", dataBase64: PNG })
    expect(html).toContain("filter:grayscale(1)")
    expect(html).toContain(`data:image/png;base64,${PNG}`)
  })

  test("drops a png whose bytes are not a png", () => {
    expect(rasterBytesLookValid("image/png", "aGVsbG8=")).toBe(false)
    expect(soalImageHtml({ source: "upload", mediaType: "image/png", dataBase64: "aGVsbG8=" })).toBe("")
  })
})

describe("SetSoalImageInputSchema", () => {
  test("accepts the two draw routes", () => {
    expect(Either.isRight(Schema.decodeUnknownEither(SetSoalImageInputSchema)({ route: "svg" }))).toBe(true)
    expect(Either.isRight(Schema.decodeUnknownEither(SetSoalImageInputSchema)({ route: "model" }))).toBe(true)
    expect(Either.isRight(Schema.decodeUnknownEither(SetSoalImageInputSchema)({ route: "upload" }))).toBe(false)
  })
})

function base64OfSize(header: string, bytes: number): string {
  return header + "A".repeat(Math.ceil(bytes / 3) * 4 - header.length)
}

describe("UploadSoalImageInputSchema", () => {
  const upload = (dataBase64: string) =>
    Schema.decodeUnknownEither(UploadSoalImageInputSchema)({ mediaType: "image/jpeg", dataBase64 })

  test("accepts an image at the 200 KB budget and rejects a larger one", () => {
    expect(SOAL_IMAGE_UPLOAD_MAX_BYTES).toBe(204_000)
    expect(Either.isRight(upload(base64OfSize("/9j/", 204_000)))).toBe(true)
    expect(Either.isLeft(upload(base64OfSize("/9j/", 204_003)))).toBe(true)
  })

  test("stored images above the upload budget still decode and render", () => {
    const stored = {
      source: "upload" as const,
      mediaType: "image/jpeg" as const,
      dataBase64: base64OfSize("/9j/", 3_000_000)
    }
    expect(Either.isRight(Schema.decodeUnknownEither(SoalImageSchema)(stored))).toBe(true)
    expect(soalImageHtml(stored)).toContain("data:image/jpeg;base64,/9j/")
  })
})

describe("rasterBytesLookValid", () => {
  const jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2w=="

  test("matches the header of each media type", () => {
    expect(rasterBytesLookValid("image/png", PNG)).toBe(true)
    expect(rasterBytesLookValid("image/jpeg", jpeg)).toBe(true)
    expect(rasterBytesLookValid("image/webp", "UklGRiQAAABXRUJQVlA4IA==")).toBe(true)
    expect(rasterBytesLookValid("image/webp", "UklGRiQAAABXQVZFVlA4IA==")).toBe(false)
    expect(rasterBytesLookValid("image/png", jpeg)).toBe(false)
  })

  test("accepts wrapped and unpadded base64", () => {
    expect(rasterBytesLookValid("image/jpeg", `${jpeg.slice(0, 8)}\n${jpeg.slice(8)}`)).toBe(true)
    expect(rasterBytesLookValid("image/jpeg", jpeg.replace(/=+$/, ""))).toBe(true)
  })

  test.each([
    ["a character outside the alphabet", "/9j/4AAQSkZJRgABAQAAAQAB!AD/"],
    ["a quote that would break out of the attribute", "/9j/4AAQSkZJRgABAQAAAQAB\"AD/"],
    ["padding inside the payload", "/9j/4AAQSkZJRg==AQAAAQABAAD/"],
    ["too much padding", "/9j/4AAQSkZJRgABAQAAAQAB===="],
    ["an impossible length", "/9j/4AAQSkZJRgABA"],
    ["padding on a partial group", "/9j/4AAQSkZJRgABA="]
  ])("rejects %s", (_name, value) => {
    expect(rasterBytesLookValid("image/jpeg", value)).toBe(false)
  })

  test("rejects payloads outside the stored size range", () => {
    expect(rasterBytesLookValid("image/jpeg", "/9j/4AAQSkZJ")).toBe(false)
    expect(rasterBytesLookValid("image/jpeg", "/9j/4AAQSkZJRg==")).toBe(false)
    expect(rasterBytesLookValid("image/jpeg", "/9j/4AAQSkZJRgAB")).toBe(true)
    expect(rasterBytesLookValid("image/jpeg", base64OfSize("/9j/", 3_000_000))).toBe(true)
    expect(rasterBytesLookValid("image/jpeg", base64OfSize("/9j/", 3_000_003))).toBe(false)
  })

  test("decodes only the header of a large image", () => {
    const large = base64OfSize("/9j/", 300_000)
    const lookups = vi.spyOn(String.prototype, "indexOf")
    const valid = rasterBytesLookValid("image/jpeg", large)
    const count = lookups.mock.calls.length
    lookups.mockRestore()
    expect(valid).toBe(true)
    expect(count).toBeLessThanOrEqual(32)
  })
})
