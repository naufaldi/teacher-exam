import { rasterBytesLookValid, type SoalImageMediaType } from "@teacher-exam/shared"
import { resizeSoalImage } from "./soal-image-resize.js"

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Validates a picked image and returns it downscaled for upload, or null when it is unusable. */
export async function fileToSoalUpload(file: File): Promise<
  { mediaType: SoalImageMediaType; dataBase64: string } | null
> {
  const mediaType = file.type
  if (mediaType !== "image/png" && mediaType !== "image/jpeg" && mediaType !== "image/webp") return null
  try {
    if (!rasterBytesLookValid(mediaType, await toBase64(file.slice(0, 12)))) return null
    const resized = await resizeSoalImage(file, mediaType)
    if (resized === null) return null
    return { mediaType: resized === file ? mediaType : "image/jpeg", dataBase64: await toBase64(resized) }
  } catch {
    return null
  }
}
