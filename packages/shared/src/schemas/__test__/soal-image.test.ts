import { expect, it, vi } from "vitest"
import {
  rasterBytesLookValid,
  sanitizeStimulusSvg,
  SetSoalImageInputSchema,
  soalImageHtml,
  SoalImageSchema,
  UploadSoalImageInputSchema
} from "../soal-image.js"
import { accepts, enforcesLimits, keepsFields } from "./schema-cases.js"

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2w=="
const svg = (inner: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>${inner}</svg>`
const HOUSE = svg(
  `<rect width="220" height="90" fill="#87CEEB"/><polygon points="30,60 75,28 120,60" fill="#E76F51"/>`,
  ` viewBox="0 0 220 140" width="220" height="140"`
)
const sized = (bytes: number) => "/9j/" + "A".repeat(Math.ceil(bytes / 3) * 4 - 4)
const jpeg = (dataBase64: string) => ({ mediaType: "image/jpeg" as const, dataBase64 })

keepsFields([
  ["an svg stimulus", SoalImageSchema, { source: "svg", svg: HOUSE }],
  ["a generated png", SoalImageSchema, { source: "generated", mediaType: "image/png", dataBase64: PNG }]
])

enforcesLimits([
  ["the image source shape", SoalImageSchema, [], [{ source: "svg", mediaType: "image/png", dataBase64: PNG }]],
  ["draw routes", SetSoalImageInputSchema, [{ route: "svg" }, { route: "model" }], [{ route: "upload" }]],
  ["the 200 KB upload budget", UploadSoalImageInputSchema, [jpeg(sized(204_000))], [jpeg(sized(204_003))]]
])

it("keeps safe SVG, also from a fenced model reply", () => {
  expect(sanitizeStimulusSvg(HOUSE)).toBe(HOUSE)
  expect(sanitizeStimulusSvg("```svg\n" + HOUSE + "\n```")).toBe(HOUSE)
})

it.each([
  ["script", svg("<script>alert(1)</script>")],
  ["onload", svg("", ` onload="alert(1)"`)],
  ["onload after a slash", `<svg/onload="alert(1)"></svg>`],
  ["onload after a quote", svg("", `onload="alert(1)"`)],
  ["onerror after a slash", svg(`<img/onerror="alert(1)" src="x">`)],
  ["SMIL set", svg(`<set attributeName="onmouseover" to="alert(1)"/>`)],
  ["SMIL animate", svg(`<animate attributeName="href" values="javascript:alert(1)"/>`)],
  ["iframe", svg(`<iframe src="https://evil.example/"></iframe>`)],
  ["style expression", svg(`<rect style="width:expression(alert(1))"></rect>`)],
  ["external image", svg(`<image href="http://169.254.169.254/"/>`)],
  ["entity-hidden javascript URL", svg(`<rect fill="javascript&#58;alert(1)"></rect>`)]
])("rejects SVG with %s", (_label, unsafe) => {
  expect(sanitizeStimulusSvg(unsafe)).toBeNull()
  expect(soalImageHtml({ source: "svg", svg: unsafe })).toBe("")
})

it("prints safe images in grayscale, including stored images above the upload budget", () => {
  const png = { source: "upload", mediaType: "image/png", dataBase64: PNG } as const
  const large = { source: "upload", ...jpeg(sized(3_000_000)) } as const
  expect(accepts(SoalImageSchema, large)).toBe(true)
  for (
    const [image, content] of [
      [{ source: "svg", svg: HOUSE }, "<rect"],
      [png, `data:image/png;base64,${PNG}`],
      [large, "data:image/jpeg;base64,/9j/"]
    ] as const
  ) {
    expect(soalImageHtml(image)).toContain("filter:grayscale(1)")
    expect(soalImageHtml(image)).toContain(content)
  }
  expect(soalImageHtml({ ...png, dataBase64: "aGVsbG8=" })).toBe("")
})

it.each<[Parameters<typeof rasterBytesLookValid>[0], string, boolean]>([
  ["image/png", PNG, true],
  ["image/png", JPEG, false],
  ["image/png", "aGVsbG8=", false],
  ["image/webp", "UklGRiQAAABXRUJQVlA4IA==", true],
  ["image/webp", "UklGRiQAAABXQVZFVlA4IA==", false],
  ["image/jpeg", JPEG, true],
  ["image/jpeg", `${JPEG.slice(0, 8)}\n${JPEG.slice(8)}`, true],
  ["image/jpeg", JPEG.replace(/=+$/, ""), true],
  ["image/jpeg", "/9j/4AAQSkZJRgABAQAAAQAB!AD/", false],
  ["image/jpeg", "/9j/4AAQSkZJRgABAQAAAQAB\"AD/", false],
  ["image/jpeg", "/9j/4AAQSkZJRg==AQAAAQABAAD/", false],
  ["image/jpeg", "/9j/4AAQSkZJRgABAQAAAQAB====", false],
  ["image/jpeg", "/9j/4AAQSkZJRgABA", false],
  ["image/jpeg", "/9j/4AAQSkZJRgABA=", false],
  ["image/jpeg", "/9j/4AAQSkZJ", false],
  ["image/jpeg", "/9j/4AAQSkZJRg==", false],
  ["image/jpeg", "/9j/4AAQSkZJRgAB", true]
])("checks %s bytes %j: %s", (type, value, valid) => {
  expect(rasterBytesLookValid(type, value)).toBe(valid)
})

it("bounds stored size and decodes only the header", () => {
  expect(rasterBytesLookValid("image/jpeg", sized(3_000_000))).toBe(true)
  expect(rasterBytesLookValid("image/jpeg", sized(3_000_003))).toBe(false)
  const large = sized(300_000)
  const lookups = vi.spyOn(String.prototype, "indexOf")
  const valid = rasterBytesLookValid("image/jpeg", large)
  const count = lookups.mock.calls.length
  lookups.mockRestore()
  expect(valid).toBe(true)
  expect(count).toBeLessThanOrEqual(32)
})
