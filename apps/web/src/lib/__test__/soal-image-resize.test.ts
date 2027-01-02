import { SOAL_IMAGE_UPLOAD_MAX_BYTES } from "@teacher-exam/shared"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { fileToSoalUpload } from "../soal-image-file.js"
import { resizeSoalImage, SOAL_IMAGE_MAX_SIDE } from "../soal-image-resize.js"

const HEADERS = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "image/webp": [..."RIFF0000WEBP"].map((char) => char.charCodeAt(0))
} as const
type MediaType = keyof typeof HEADERS

function imageBytes(type: MediaType, size: number) {
  const bytes = new Uint8Array(size)
  bytes.set(HEADERS[type])
  return bytes
}

function imageFile(type: MediaType, size: number) {
  return new File([imageBytes(type, size)], "foto", { type })
}

type Encoded = { width: number; height: number; type: string | undefined; quality: number }
let encoded: Array<Encoded>
let bytesPerPixel: number
const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn(), imageSmoothingQuality: "low" }
const close = vi.fn()

function stubBitmap(width: number, height: number) {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close })))
}

beforeEach(() => {
  encoded = []
  bytesPerPixel = 0.2
  vi.clearAllMocks()
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function(
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
    quality?: number
  ) {
    const q = quality ?? 1
    encoded.push({ width: this.width, height: this.height, type, quality: q })
    const size = Math.min(Math.round(this.width * this.height * bytesPerPixel * q), SOAL_IMAGE_UPLOAD_MAX_BYTES + 1)
    callback(new Blob([imageBytes("image/jpeg", size)], { type: "image/jpeg" }))
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("resizeSoalImage", () => {
  test.each([
    [4032, 3024, 800, 600],
    [3024, 4032, 600, 800]
  ])("shrinks a %ix%i photo to %ix%i JPEG", async (width, height, outWidth, outHeight) => {
    stubBitmap(width, height)
    const result = await resizeSoalImage(imageFile("image/jpeg", 3_000_000), "image/jpeg")
    expect(SOAL_IMAGE_MAX_SIDE).toBe(800)
    expect(result?.type).toBe("image/jpeg")
    expect(encoded).toHaveLength(1)
    expect(encoded[0]).toMatchObject({ width: outWidth, height: outHeight, type: "image/jpeg" })
    expect(close).toHaveBeenCalledOnce()
  })

  test.each(["image/png", "image/jpeg"] as const)("keeps a small %s untouched", async (type) => {
    stubBitmap(800, 500)
    const file = imageFile(type, 50_000)
    expect(await resizeSoalImage(file, type)).toBe(file)
    expect(encoded).toHaveLength(0)
    expect(close).toHaveBeenCalledOnce()
  })

  test("re-encodes a heavy PNG on a white background without enlarging it", async () => {
    stubBitmap(600, 400)
    const result = await resizeSoalImage(imageFile("image/png", 500_000), "image/png")
    expect(result?.type).toBe("image/jpeg")
    expect(encoded[0]).toMatchObject({ width: 600, height: 400 })
    expect(context.fillStyle).toBe("#ffffff")
    expect(context.fillRect.mock.invocationCallOrder[0]).toBeLessThan(
      context.drawImage.mock.invocationCallOrder[0] ?? 0
    )
  })

  test("converts WebP to JPEG", async () => {
    stubBitmap(300, 200)
    const result = await resizeSoalImage(imageFile("image/webp", 10_000), "image/webp")
    expect(result?.type).toBe("image/jpeg")
  })

  test("lowers quality and then size until the image fits the budget", async () => {
    stubBitmap(4000, 4000)
    bytesPerPixel = 1.2
    const result = await resizeSoalImage(imageFile("image/jpeg", 3_000_000), "image/jpeg")
    expect(result?.size).toBeLessThanOrEqual(SOAL_IMAGE_UPLOAD_MAX_BYTES)
    expect(encoded[1]?.quality).toBeLessThan(encoded[0]?.quality ?? 0)
    expect(encoded.at(-1)?.width).toBeLessThan(800)
  })

  test("gives up when nothing fits the budget", async () => {
    stubBitmap(4000, 4000)
    bytesPerPixel = 1000
    expect(await resizeSoalImage(imageFile("image/jpeg", 3_000_000), "image/jpeg")).toBeNull()
    expect(close).toHaveBeenCalledOnce()
  })
})

describe("fileToSoalUpload", () => {
  test("uploads the resized JPEG", async () => {
    stubBitmap(4032, 3024)
    const upload = await fileToSoalUpload(imageFile("image/png", 4_000_000))
    expect(upload?.mediaType).toBe("image/jpeg")
    expect(atob(upload?.dataBase64 ?? "").length).toBeLessThanOrEqual(SOAL_IMAGE_UPLOAD_MAX_BYTES)
  })

  test("rejects a file the browser cannot decode", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("decode failed")
      })
    )
    expect(await fileToSoalUpload(imageFile("image/jpeg", 1000))).toBeNull()
  })

  test("rejects bytes that do not match the declared type", async () => {
    stubBitmap(100, 100)
    const file = new File([imageBytes("image/png", 100)], "foto.jpg", { type: "image/jpeg" })
    expect(await fileToSoalUpload(file)).toBeNull()
    expect(createImageBitmap).not.toHaveBeenCalled()
  })
})
