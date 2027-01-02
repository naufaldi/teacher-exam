import type { ExamWithQuestions, ExportVariant } from "@teacher-exam/shared"
import { Effect, ManagedRuntime } from "effect"
import { chromium } from "playwright"
import { afterEach, describe, expect, it, vi } from "vitest"
import { setWorkerBrowserRun } from "../export-browser-run.js"
import { isAllowedExportResourceUrl } from "../export-chromium-guard.js"
import { renderExamHtml } from "../export-render.js"
import { type BrowserHandle, type BrowserPage, ExportService, makeExportServiceLive } from "../export-service.js"
import {
  CIRCLE,
  docxPart,
  drawings,
  JPEG,
  makeExam,
  mcq,
  media,
  paragraphs,
  PNG,
  rasterOutput,
  SVG,
  trueFalse,
  WEBP
} from "./export-fixtures.js"

const exam = makeExam()
const PDF = new TextEncoder().encode("%PDF-fake")
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 2000, interval: 5 })
const fail = async (): Promise<never> => {
  throw new Error("browser failed")
}

type Fake = BrowserHandle & {
  closes: number
  connected: boolean
  disconnect: () => void
  pages: Array<BrowserPage & { closed: boolean }>
  render: () => Promise<Uint8Array>
  holdClose: Promise<void>
}

function fakeBrowser(): Fake {
  const fake: Fake = {
    closes: 0,
    connected: true,
    disconnect: () => {},
    pages: [],
    render: async () => PDF,
    holdClose: Promise.resolve(),
    close: async () => {
      fake.closes += 1
      await fake.holdClose
    },
    isConnected: () => fake.connected,
    onDisconnect: (listener) => {
      fake.disconnect = listener
    },
    newPage: async () => {
      const page = {
        closed: false,
        setContent: async () => {},
        pdf: () => fake.render(),
        runScript: async () => rasterOutput(1),
        close: async () => {
          page.closed = true
        }
      }
      fake.pages.push(page)
      return page
    }
  }
  return fake
}

const runtimes: Array<{ dispose: () => Promise<void> }> = []

/** Starts an export service whose launches hand out `browsers` in order; an Error fails that launch. */
function start(browsers: Array<BrowserHandle | Error | Promise<BrowserHandle>> = [], idleTimeoutMs = 60_000) {
  const launch = vi.fn(async () => {
    const next = await browsers[launch.mock.calls.length - 1]
    if (next === undefined || next instanceof Error) throw next ?? new Error("no browser")
    return next
  })
  const runtime = ManagedRuntime.make(makeExportServiceLive({ launchBrowser: launch, idleTimeoutMs }))
  runtimes.push(runtime)
  const pdf = Effect.flatMap(ExportService, (service) => service.exportExamPdf(exam, { variant: "soal" }))
  return {
    launches: () => launch.mock.calls.length,
    dispose: () => runtime.dispose(),
    pdf: async () => decode(await runtime.runPromise(pdf)),
    failure: () => runtime.runPromise(Effect.flip(pdf)),
    docx: (source: ExamWithQuestions, variant: ExportVariant = "soal") =>
      runtime.runPromise(Effect.flatMap(ExportService, (service) => service.exportExamDocx(source, { variant })))
  }
}

afterEach(async () => {
  setWorkerBrowserRun(undefined)
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
})

it("renders a PDF and rasterizes DOCX figures with real Chromium", async (ctx) => {
  const available = await chromium.launch({ headless: true }).then((b) => b.close()).then(() => true, () => false)
  if (!available) ctx.skip()
  const runtime = ManagedRuntime.make(makeExportServiceLive())
  runtimes.push(runtime)
  const service = await runtime.runPromise(ExportService)
  const pdf = await runtime.runPromise(service.exportExamPdf(exam, { variant: "soal" }))
  expect(decode(pdf.slice(0, 4))).toBe("%PDF")
  const figures = makeExam({ questions: [{ ...mcq, figure: CIRCLE, image: { source: "svg", svg: SVG } }] })
  expect(drawings(await runtime.runPromise(service.exportExamDocx(figures, { variant: "soal" })))).toBe(2)
}, 30_000)

it("lets Chromium load only data URLs and about:blank", () => {
  const urls = ["data:image/png;base64,abc", "about:blank", "https://evil.example/x", "file:///etc/passwd"]
  expect([...urls, "http://127.0.0.1/secret"].filter((url) => isAllowedExportResourceUrl(url))).toEqual(
    urls.slice(0, 2)
  )
})

describe("browser lifecycle", () => {
  it("shares one browser, caps renders at two and closes it once idle", async () => {
    const browser = fakeBrowser()
    const launching = Promise.withResolvers<BrowserHandle>()
    const rendering = Promise.withResolvers<Uint8Array>()
    browser.render = () => rendering.promise
    const app = start([launching.promise], 40)
    const pending = Promise.all([app.pdf(), app.pdf(), app.pdf()])
    await until(() => app.launches() === 1)
    launching.resolve(browser)
    await until(() => browser.pages.length === 2)
    await sleep(80)
    expect(browser).toMatchObject({ closes: 0, pages: [{ closed: false }, { closed: false }] })
    rendering.resolve(PDF)
    expect(await pending).toEqual(["%PDF-fake", "%PDF-fake", "%PDF-fake"])
    expect(app.launches()).toBe(1)
    expect(browser.pages.map((page) => page.closed)).toEqual([true, true, true])
    await until(() => browser.closes === 1)
  })

  it("closes an open browser when the runtime is disposed", async () => {
    const browser = fakeBrowser()
    const app = start([browser])
    await app.pdf()
    expect(browser.closes).toBe(0)
    await app.dispose()
    expect(browser.closes).toBe(1)
  })

  it("waits for an idle close in progress before relaunching", async () => {
    const [first, second] = [fakeBrowser(), fakeBrowser()]
    const closing = Promise.withResolvers<void>()
    first.holdClose = closing.promise
    const app = start([first, second], 20)
    await app.pdf()
    await until(() => first.closes === 1)
    const next = app.pdf()
    await sleep(50)
    expect(app.launches()).toBe(1)
    closing.resolve()
    expect(await next).toBe("%PDF-fake")
    expect([app.launches(), first.closes, second.pages[0]?.closed]).toEqual([2, 1, true])
  })

  it("reuses a healthy browser after a render error", async () => {
    const browser = fakeBrowser()
    const app = start([browser])
    browser.render = fail
    expect(await app.failure()).toMatchObject({ _tag: "ExportError", reason: "Failed to render PDF from exam HTML" })
    browser.render = async () => PDF
    expect(await app.pdf()).toBe("%PDF-fake")
    expect([app.launches(), browser.closes]).toEqual([1, 0])
    expect(browser.pages.map((page) => page.closed)).toEqual([true, true])
  })

  it("retries a failed launch", async () => {
    const app = start([new Error("missing chromium"), fakeBrowser()])
    expect(await app.failure()).toMatchObject({ _tag: "ExportError", reason: "Failed to launch Chromium browser" })
    expect(await app.pdf()).toBe("%PDF-fake")
  })

  it.each<[string, (browser: Fake) => void, string]>([
    ["a page cannot open", (b) => (b.newPage = fail), "Failed to open browser page"],
    [
      "it disconnects while opening a page",
      (b) => (b.newPage = () => {
        b.disconnect()
        return fail()
      }),
      "Failed to open browser page"
    ],
    [
      "it disconnects while rendering",
      (b) => (b.render = () => {
        b.connected = false
        return fail()
      }),
      "Failed to render PDF from exam HTML"
    ]
  ])("replaces a browser once when %s", async (_label, breakIt, reason) => {
    const [first, second] = [fakeBrowser(), fakeBrowser()]
    breakIt(first)
    const app = start([first, second])
    expect(await app.failure()).toMatchObject({ _tag: "ExportError", reason })
    expect(first.closes).toBe(1)
    expect(first.pages.every((page) => page.closed)).toBe(true)
    expect(await app.pdf()).toBe("%PDF-fake")
    expect([app.launches(), second.pages[0]?.closed]).toEqual([2, true])
  })

  it("replaces a browser that disconnects between exports", async () => {
    const [first, second] = [fakeBrowser(), fakeBrowser()]
    const app = start([first, second])
    await app.pdf()
    first.disconnect()
    await until(() => first.closes === 1)
    expect(await app.pdf()).toBe("%PDF-fake")
    expect(second.pages).toHaveLength(1)
  })

  it("keeps a retired browser alive until its sibling export finishes", async () => {
    const [first, second] = [fakeBrowser(), fakeBrowser()]
    const rendering = Promise.withResolvers<Uint8Array>()
    first.render = () => rendering.promise
    const app = start([first, second])
    const sibling = app.pdf()
    await until(() => first.pages.length === 1)
    first.newPage = fail
    expect(await app.failure()).toMatchObject({ reason: "Failed to open browser page" })
    expect(first.closes).toBe(0)
    rendering.resolve(PDF)
    expect(await sibling).toBe("%PDF-fake")
    expect([first.closes, first.pages[0]?.closed]).toEqual([1, true])
    expect(await app.pdf()).toBe("%PDF-fake")
    expect(app.launches()).toBe(2)
  })
})

describe("Worker Browser Run", () => {
  it("renders PDFs without launching local Chromium", async () => {
    const quickAction = vi.fn(async () => new Response("%PDF-run"))
    setWorkerBrowserRun({ quickAction })
    const app = start()
    expect(await app.pdf()).toBe("%PDF-run")
    expect(quickAction).toHaveBeenCalledWith("pdf", { html: renderExamHtml(exam, "soal") })
    quickAction.mockResolvedValue(new Response("busy", { status: 429 }))
    expect(await app.failure()).toMatchObject({ reason: "Failed to render PDF with Browser Run" })
    expect(app.launches()).toBe(0)
  })
})

describe("DOCX images", () => {
  const withFigure = makeExam({ questions: [{ ...mcq, figure: CIRCLE }] })
  const bindRaster = (respond: () => Response) => {
    const quickAction = vi.fn(async (_action: string, _input: { html: string }) => respond())
    setWorkerBrowserRun({ quickAction })
    return quickAction
  }

  it("embeds PNG and JPEG at their aspect ratio without a browser", async () => {
    const app = start()
    const bytes = await app.docx(makeExam({
      questions: [
        { ...mcq, image: { source: "upload", mediaType: "image/png", dataBase64: PNG } },
        { ...trueFalse, image: { source: "upload", mediaType: "image/jpeg", dataBase64: JPEG } }
      ]
    }))
    expect(media(bytes).sort().map((name) => name.split(".").pop())).toEqual(["jpg", "png"])
    const sizes = [...docxPart(bytes).matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)]
    expect(sizes.map((size) => Number(size[1]) / Number(size[2]))).toEqual([2, 2])
    expect(app.launches()).toBe(0)
  })

  it("rasterizes figures, SVG and WebP in one Browser Run call, only for variants with questions", async () => {
    const calls = bindRaster(() => Response.json({ success: true, result: rasterOutput(3) }))
    const source = makeExam({
      questions: [
        { ...mcq, figure: CIRCLE, image: { source: "svg", svg: SVG } },
        { ...trueFalse, image: { source: "upload", mediaType: "image/webp", dataBase64: WEBP } as never }
      ]
    })
    const app = start()
    expect(drawings(await app.docx(source))).toBe(3)
    expect(drawings(await app.docx(source, "soal_lembar_jawaban"))).toBe(3)
    await app.docx(source, "kunci")
    expect(calls).toHaveBeenCalledTimes(2)
    expect(calls.mock.calls[0]?.[0]).toBe("content")
    expect(calls.mock.calls[0]?.[1].html).toMatch(/<circle[\s\S]*data:image\/webp;base64,/)
  })

  it("rasterizes through a local browser page and closes it", async () => {
    const browser = fakeBrowser()
    expect(drawings(await start([browser]).docx(withFigure))).toBe(1)
    expect(browser.pages[0]?.closed).toBe(true)
  })

  it.each([
    ["busy", () => new Response("busy", { status: 429 })],
    ["garbage", () => Response.json({ result: `<div id="raster-done"><output>AAAA</output></div>` })],
    ["malformed", () => Response.json({ nope: true })]
  ])("still exports when rasterizing is %s", async (_label, respond) => {
    bindRaster(respond)
    const bytes = await start().docx(withFigure)
    expect(drawings(bytes)).toBe(0)
    expect(paragraphs(docxPart(bytes))).toContain("[Gambar tidak dapat dimuat]")
  })

  it("still exports when no local browser launches", async () => {
    expect(paragraphs(docxPart(await start().docx(withFigure)))).toContain("a. apel")
  })

  it("skips unsafe SVG without opening a browser", async () => {
    const calls = bindRaster(() => Response.json({ result: rasterOutput(1) }))
    const image = { source: "svg" as const, svg: "<svg><script>alert(1)</script></svg>" }
    expect(drawings(await start().docx(makeExam({ questions: [{ ...mcq, image }] })))).toBe(0)
    expect(calls).not.toHaveBeenCalled()
  })
})
