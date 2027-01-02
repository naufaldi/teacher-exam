import { type Question, rasterBytesLookValid, renderFigureSvg, sanitizeStimulusSvg } from "@teacher-exam/shared"

export type DocxImage = {
  readonly type: "png" | "jpg"
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
}

/** Renders each HTML fragment (an inline SVG or an img) to PNG bytes; null marks a failed fragment. */
export type Rasterize = (fragments: ReadonlyArray<string>) => Promise<ReadonlyArray<Uint8Array | null>>

const MAX_WIDTH = 260
const MAX_HEIGHT = 200
const RASTER_SCALE = 2

export const RASTER_DONE_SELECTOR = "#raster-done"

/** Browser script that draws every `[data-raster]` fragment on a canvas and records the PNG results. */
export const RASTER_SCRIPT = `(async () => {
  const draw = async (slot) => {
    try {
      let img = slot.querySelector("img")
      let width, height
      const svg = slot.querySelector("svg")
      if (svg) {
        const box = svg.viewBox.baseVal
        const attr = (name) => { const v = svg.getAttribute(name) || ""; return /^[\\d.]+(px)?$/.test(v) ? parseFloat(v) : 0 }
        width = attr("width") || (box && box.width) || 300
        height = attr("height") || (box && box.height) || 150
        if (!attr("height") && box && box.width) height = width * box.height / box.width
        if (!attr("width") && box && box.height) width = height * box.width / box.height
        svg.setAttribute("width", width)
        svg.setAttribute("height", height)
        img = new Image()
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg))
      }
      await img.decode()
      width = width || img.naturalWidth
      height = height || img.naturalHeight
      const scale = Math.min(${MAX_WIDTH} / width, ${MAX_HEIGHT} / height, svg ? Infinity : 1) * ${RASTER_SCALE}
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      const ctx = canvas.getContext("2d")
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      if (slot.dataset.raster === "gray") ctx.filter = "grayscale(1)"
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL("image/png").split(",")[1]
    } catch (e) {
      return ""
    }
  }
  const results = await Promise.all(Array.from(document.querySelectorAll("[data-raster]"), draw))
  const done = document.createElement("div")
  done.id = "raster-done"
  for (const result of results) {
    const output = document.createElement("output")
    output.textContent = result
    done.appendChild(output)
  }
  document.body.replaceChildren(done)
})()`

/** Builds the page that holds every fragment for one rasterizing pass. */
export function rasterPageHtml(fragments: ReadonlyArray<string>): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${fragments.join("")}</body></html>`
}

/** Reads the PNG results that RASTER_SCRIPT left in the page. */
export function readRasterResults(html: string): Array<Uint8Array | null> {
  const done = /<div id="raster-done">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ""
  return [...done.matchAll(/<output>([A-Za-z0-9+/=]*)<\/output>/g)].map((match) =>
    match[1] ? new Uint8Array(Buffer.from(match[1], "base64")) : null
  )
}

function jpegSize(view: DataView): { width: number; height: number } | null {
  let offset = 2
  while (offset + 9 < view.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) }
    }
    offset += 2 + view.getUint16(offset + 2)
  }
  return null
}

function toDocxImage(type: DocxImage["type"], data: Uint8Array, pixelScale: number): DocxImage | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const isPng = data.byteLength > 24 && view.getUint32(0) === 0x89504e47
  const size = type === "jpg"
    ? jpegSize(view)
    : isPng
    ? { width: view.getUint32(16), height: view.getUint32(20) }
    : null
  if (size === null || size.width === 0 || size.height === 0) return null
  const fit = Math.min(MAX_WIDTH / size.width, MAX_HEIGHT / size.height, 1 / pixelScale)
  return {
    type,
    data,
    width: Math.max(1, Math.round(size.width * fit)),
    height: Math.max(1, Math.round(size.height * fit))
  }
}

type Source = { readonly ready: DocxImage | null } | { readonly fragment: string }

function sourcesOf(q: Question): Array<Source> {
  const sources: Array<Source> = []
  if (q.figure) sources.push({ fragment: `<div data-raster="color">${renderFigureSvg(q.figure)}</div>` })
  const image = q.image
  if (!image) return sources
  if (image.source === "svg") {
    const svg = sanitizeStimulusSvg(image.svg)
    if (svg !== null) sources.push({ fragment: `<div data-raster="gray">${svg}</div>` })
    return sources
  }
  if (!rasterBytesLookValid(image.mediaType, image.dataBase64)) return sources
  const base64 = image.dataBase64.replaceAll(/\s/g, "")
  const mediaType: string = image.mediaType
  if (mediaType === "image/png" || mediaType === "image/jpeg") {
    const data = new Uint8Array(Buffer.from(base64, "base64"))
    sources.push({ ready: toDocxImage(mediaType === "image/png" ? "png" : "jpg", data, 1) })
  } else {
    sources.push({ fragment: `<div data-raster="gray"><img src="data:${mediaType};base64,${base64}"></div>` })
  }
  return sources
}

/**
 * Resolves the figures and images of each question, in question order, into formats Word accepts.
 * PNG and JPEG pass through; everything else is rasterized in one batch. Failures become null.
 */
export async function loadDocxImages(
  questions: ReadonlyArray<Question>,
  rasterize: Rasterize | undefined
): Promise<Array<Array<DocxImage | null>>> {
  const perQuestion = questions.map((q) => sourcesOf(q))
  const fragments = perQuestion.flat().flatMap((source) => ("fragment" in source ? [source.fragment] : []))
  let rendered: ReadonlyArray<Uint8Array | null> = []
  if (fragments.length > 0 && rasterize !== undefined) {
    try {
      rendered = await rasterize(fragments)
    } catch {
      rendered = []
    }
  }
  let next = 0
  return perQuestion.map((sources) =>
    sources.map((source) => {
      if ("ready" in source) return source.ready
      const png = rendered[next++]
      return png ? toDocxImage("png", png, RASTER_SCALE) : null
    })
  )
}
