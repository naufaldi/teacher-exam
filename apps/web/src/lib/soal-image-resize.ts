import { SOAL_IMAGE_UPLOAD_MAX_BYTES, type SoalImageMediaType } from "@teacher-exam/shared"

export const SOAL_IMAGE_MAX_SIDE = 800

const JPEG_QUALITIES = [0.85, 0.7, 0.55]
const SHRINK_STEPS = [1, 0.8, 0.6, 0.4]

function drawScaled(bitmap: ImageBitmap, scale: number): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext("2d")
  if (context === null) return null
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = "high"
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas
}

function encodeJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality)
  })
}

/**
 * Fits an image into 800 px on the long side and the upload byte budget.
 * Small PNG and JPEG files pass through unchanged; everything else becomes JPEG.
 * Resolves to null when the image cannot be made to fit, and rejects when it cannot be decoded.
 */
export async function resizeSoalImage(file: Blob, mediaType: SoalImageMediaType): Promise<Blob | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const longSide = Math.max(bitmap.width, bitmap.height)
    if (mediaType !== "image/webp" && longSide <= SOAL_IMAGE_MAX_SIDE && file.size <= SOAL_IMAGE_UPLOAD_MAX_BYTES) {
      return file
    }
    const fit = Math.min(1, SOAL_IMAGE_MAX_SIDE / longSide)
    for (const step of SHRINK_STEPS) {
      const canvas = drawScaled(bitmap, fit * step)
      if (canvas === null) return null
      for (const quality of JPEG_QUALITIES) {
        const blob = await encodeJpeg(canvas, quality)
        if (blob === null) return null
        if (blob.size <= SOAL_IMAGE_UPLOAD_MAX_BYTES) return blob
      }
    }
    return null
  } finally {
    bitmap.close()
  }
}
