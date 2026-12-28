import { brandExamId, brandUserId, type ExamWithQuestions, type ExportVariant } from "@teacher-exam/shared"
import { Effect, ManagedRuntime } from "effect"
import fs from "node:fs"
import { inflateRawSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { setWorkerBrowserRun } from "../export-browser-run.js"
import { renderExamHtml } from "../export-render.js"
import {
  type BrowserHandle,
  type BrowserPage,
  ExportService,
  ExportServiceLive,
  makeExportServiceLive
} from "../export-service.js"

const NOW = "2024-01-01T00:00:00.000Z"

/**
 * Playwright ships the chromium module whether or not a launchable browser is
 * installed. The PDF path needs the real browser, so probe it once by launching
 * and closing it. CI runners without `playwright install` skip the PDF tests;
 * local dev and any runner with the browser installed run them for real.
 */
let chromiumLaunchable: Promise<boolean> | null = null

async function chromiumBinaryAvailable(): Promise<boolean> {
  if (chromiumLaunchable === null) {
    chromiumLaunchable = (async () => {
      try {
        const { chromium } = await import("playwright")
        const browser = await chromium.launch({ headless: true })
        await browser.close()
        return true
      } catch {
        return false
      }
    })()
  }
  return chromiumLaunchable
}

function processesOnLinux(): boolean {
  return fs.existsSync("/proc/self/stat")
}

function browserMainPids(): Array<number> {
  const pids: Array<number> = []
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8")
      const close = stat.lastIndexOf(")")
      const fields = stat.slice(close + 2).split(" ")
      if (Number(fields[1]) !== process.pid) continue
      const cmdline = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8").replaceAll("\0", " ")
      if (/chrom(e|ium)/i.test(cmdline)) pids.push(Number(entry))
    } catch {
      // Process exited while scanning /proc.
    }
  }
  return pids
}

function chromeDescendantPids(): Array<number> {
  const procs = new Map<number, { ppid: number; chrome: boolean }>()
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8")
      const close = stat.lastIndexOf(")")
      const comm = stat.slice(stat.indexOf("(") + 1, close)
      const fields = stat.slice(close + 2).split(" ")
      if (fields[0] === "Z") continue
      const cmdline = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8").replaceAll("\0", " ")
      procs.set(Number(entry), {
        ppid: Number(fields[1]),
        chrome: /chrom(e|ium)/i.test(comm) || cmdline.includes("chrome-headless-shell")
      })
    } catch {
      // Process exited while scanning /proc.
    }
  }
  const tree = new Set<number>([process.pid])
  let changed = true
  while (changed) {
    changed = false
    for (const [pid, info] of procs) {
      if (!tree.has(pid) && tree.has(info.ppid)) {
        tree.add(pid)
        changed = true
      }
    }
  }
  return [...tree].filter((pid) => pid !== process.pid && procs.get(pid)?.chrome === true)
}

function killChromeDescendants(): void {
  for (const pid of chromeDescendantPids()) {
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // Already exited.
    }
  }
}

async function waitForNoChrome(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (chromeDescendantPids().length === 0) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return chromeDescendantPids().length === 0
}

function pdfSignature(bytes: Uint8Array): string {
  return String.fromCharCode(...Array.from(bytes.slice(0, 4)))
}

async function chromiumLifecycleAvailable(ctx: { skip: () => void }): Promise<boolean> {
  if (!processesOnLinux() || !(await chromiumBinaryAvailable())) {
    ctx.skip()
    return false
  }
  return true
}

type FakePage = BrowserPage & { closed: boolean; content: string | null }

type FakeBrowser = {
  handle: BrowserHandle
  state: {
    closeCalls: number
    pages: Array<FakePage>
    connected: boolean
    disconnected?: () => void
  }
}

function makeFakeBrowser(): FakeBrowser {
  const state: FakeBrowser["state"] = { closeCalls: 0, pages: [], connected: true }
  const handle: BrowserHandle = {
    close: async () => {
      state.closeCalls += 1
    },
    isConnected: () => state.connected,
    onDisconnect: (listener) => {
      state.disconnected = listener
    },
    newPage: async () => {
      const page: FakePage = {
        closed: false,
        content: null,
        setContent: async (html) => {
          page.content = html
        },
        pdf: async () => new TextEncoder().encode("%PDF-fake"),
        close: async () => {
          page.closed = true
        }
      }
      state.pages.push(page)
      return page
    }
  }
  return { handle, state }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return predicate()
}

const exportPdf = (variant: ExportVariant = "soal") =>
  Effect.gen(function*() {
    const service = yield* ExportService
    return yield* service.exportExamPdf(makeExam(), { variant })
  })

function makeExam(): ExamWithQuestions {
  return {
    id: brandExamId("exam-export-1"),
    userId: brandUserId("test-user-id"),
    title: "Bahasa Indonesia · Kelas 6 · Teks Narasi",
    subject: "bahasa_indonesia",
    grade: 6,
    difficulty: "sedang",
    topics: ["Teks Narasi"],
    reviewMode: "fast",
    status: "final",
    schoolName: "SD Nusantara",
    academicYear: "2025/2026",
    examType: "formatif",
    examDate: "23 April 2026",
    durationMinutes: 60,
    instructions: "Pilih jawaban yang benar.",
    classContext: null,
    discussionMd: null,
    createdAt: NOW,
    updatedAt: NOW,
    questions: [
      {
        _tag: "mcq_single",
        id: "q-1" as never,
        examId: brandExamId("exam-export-1"),
        number: 1,
        text: "Berapakah hasil dari 2 + 2?",
        options: { a: "3", b: "4", c: "5", d: "6" },
        correct: "b",
        topic: "Teks Narasi",
        difficulty: "mudah",
        status: "accepted",
        validationStatus: null,
        validationReason: null,
        createdAt: NOW
      }
    ]
  }
}

describe("renderExamHtml", () => {
  it("produces an HTML document containing the exam title and question text", () => {
    const html = renderExamHtml(makeExam(), "soal")
    expect(html).toContain("<!DOCTYPE html>")
    expect(html).toContain("Bahasa Indonesia")
    expect(html).toContain("2 + 2")
  })

  it("renders the kunci (answer key) variant with the correct answer", () => {
    const html = renderExamHtml(makeExam(), "kunci")
    expect(html).toContain("KUNCI JAWABAN")
    expect(html).toContain("B")
  })

  it("renders the pembahasan variant heading even without discussion markdown", () => {
    const html = renderExamHtml(makeExam(), "pembahasan")
    expect(html).toContain("PEMBAHASAN")
  })

  it("prints a soal image in grayscale and keeps the geometry figure", () => {
    const exam = makeExam()
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#336699"/></svg>`
    const question = exam.questions[0]
    if (question === undefined) throw new Error("missing question")
    exam.questions = [{
      ...question,
      figure: { type: "circle", radius: 7, label: "r = 7 cm" },
      image: { source: "svg", svg }
    }]
    const html = renderExamHtml(exam, "soal")
    expect(html).toContain("filter:grayscale(1)")
    expect(html).toContain("<rect")
    expect(html).toContain("circle")
  })

  it("inlines the shared circle svg for a diagram soal", () => {
    const exam = makeExam()
    const first = exam.questions[0]
    if (first === undefined || first._tag !== "mcq_single") {
      throw new Error("fixture soal missing")
    }
    const html = renderExamHtml({
      ...exam,
      questions: [{
        ...first,
        figure: { type: "circle", radius: 7, measure: { kind: "area" } }
      }]
    }, "soal")
    expect(html).toContain("<circle cx=\"126\" cy=\"76\" r=\"56\"")
    expect(html).toContain("<span class=\"opt-letter\">a.</span> <span>3</span>")
    expect(html).toContain(".options { margin: 4px 0 0; }")
  })

  it("prints each PG, PG kompleks, and benar/salah label once", () => {
    const exam = makeExam()
    const base = exam.questions[0]
    if (base === undefined || base._tag !== "mcq_single") throw new Error("fixture soal missing")
    const shared = {
      examId: base.examId,
      topic: base.topic,
      difficulty: base.difficulty,
      status: base.status,
      validationStatus: base.validationStatus,
      validationReason: base.validationReason,
      createdAt: base.createdAt
    }
    const html = renderExamHtml({
      ...exam,
      questions: [
        {
          ...shared,
          _tag: "mcq_single",
          id: "q-pg" as never,
          number: 1,
          text: "Rumah pada gambar berada di sebelah...",
          options: { a: "pohon", b: "sungai", c: "gunung", d: "sekolah" },
          correct: "a"
        },
        {
          ...shared,
          _tag: "mcq_multi",
          id: "q-pgk" as never,
          number: 2,
          text: "Pilih dua jawaban yang benar.",
          options: { a: "akar", b: "daun", c: "bunga", d: "buah" },
          correct: ["a", "c"]
        },
        {
          ...shared,
          _tag: "true_false",
          id: "q-bs" as never,
          number: 3,
          text: "Tentukan benar atau salah.",
          statements: [
            { text: "pohon tinggi", answer: true },
            { text: "sungai mengalir", answer: false },
            { text: "gunung tinggi", answer: true }
          ]
        }
      ]
    }, "soal")

    const lists = html.match(/<div class="options"[\s\S]*?<\/div>/g) ?? []
    expect(lists).toEqual([
      "<div class=\"options\"><p><span class=\"opt-letter\">a.</span> <span>pohon</span></p><p><span class=\"opt-letter\">b.</span> <span>sungai</span></p><p><span class=\"opt-letter\">c.</span> <span>gunung</span></p><p><span class=\"opt-letter\">d.</span> <span>sekolah</span></p></div>",
      "<div class=\"options\"><p><span class=\"opt-letter\">a.</span> <span>akar</span></p><p><span class=\"opt-letter\">b.</span> <span>daun</span></p><p><span class=\"opt-letter\">c.</span> <span>bunga</span></p><p><span class=\"opt-letter\">d.</span> <span>buah</span></p></div>"
    ])
    expect(html.match(/\.options \{[^}]+\}/)?.[0]).toBe(".options { margin: 4px 0 0; }")
    expect(html).not.toContain("<ol class=\"options\"")
    expect(html).toContain(
      "<table class=\"tf\"><thead><tr><th>Pernyataan</th><th>B</th><th>S</th></tr></thead><tbody><tr><td>1</td><td class=\"bs\">○</td><td class=\"bs\">○</td></tr><tr><td>2</td><td class=\"bs\">○</td><td class=\"bs\">○</td></tr><tr><td>3</td><td class=\"bs\">○</td><td class=\"bs\">○</td></tr></tbody></table>"
    )
    expect(html).not.toContain("opt-letter\">1.")
    expect(html).not.toContain("<th>B</th><th>B</th>")
    expect(html).not.toContain("<th>S</th><th>S</th>")
  })
})

function docxDocumentXml(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes)
  let offset = 0
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8")
    const dataStart = offset + 30 + nameLen + extraLen
    const compressed = buf.subarray(dataStart, dataStart + compSize)
    if (name === "word/document.xml") {
      const raw = method === 0 ? compressed : inflateRawSync(compressed)
      return raw.toString("utf8")
    }
    offset = dataStart + compSize
  }
  throw new Error("word/document.xml missing")
}

async function exportDocxXml(variant: ExportVariant): Promise<string> {
  const exam = makeExam()
  exam.questions = [
    exam.questions[0]!,
    {
      ...exam.questions[0]!,
      id: "q-2" as never,
      number: 2,
      text: "Mana yang lebih panjang?",
      correct: "c"
    }
  ]
  exam.questions[0] = {
    ...exam.questions[0]!,
    text: "Hitung $3 + 3$."
  }
  const program = Effect.gen(function*() {
    const service = yield* ExportService
    return yield* service.exportExamDocx(exam, { variant })
  })
  const bytes = await Effect.runPromise(program.pipe(Effect.provide(ExportServiceLive)))
  return docxDocumentXml(bytes)
}

describe("kisi-kisi and kartu soal docx", () => {
  it("puts each question stem on its own kisi-kisi row", async () => {
    const xml = await exportDocxXml("kisi_kisi")
    expect(xml).toContain("KISI-KISI")
    expect(xml).toContain("Hitung 3 + 3.")
    expect(xml).not.toContain("$")
    expect(xml).toContain("Mana yang lebih panjang?")
    expect(xml).toContain("Pilihan ganda")
    expect(xml).toContain("mudah")
    expect(xml).toContain("Teks Narasi")
    expect(xml.match(/<w:tr[\s>]/g)?.length).toBe(3)
  })

  it("puts the stem and answer key on each kartu soal row", async () => {
    const xml = await exportDocxXml("kartu_soal")
    expect(xml).toContain("KARTU SOAL")
    expect(xml).toContain("Hitung 3 + 3.")
    expect(xml).toContain("Mana yang lebih panjang?")
    expect(xml).toContain(">B</w:t>")
    expect(xml).toContain(">C</w:t>")
    expect(xml.match(/<w:tr[\s>]/g)?.length).toBe(3)
  })
})

describe("ExportService", () => {
  it("exportExamDocx returns a valid Office Open XML (zip) document", async () => {
    const layer = ExportServiceLive
    const program = Effect.gen(function*() {
      const service = yield* ExportService
      return yield* service.exportExamDocx(makeExam(), { variant: "soal" })
    })
    const bytes = await Effect.runPromise(program.pipe(Effect.provide(layer)))
    expect(bytes.length).toBeGreaterThan(0)
    // DOCX is a ZIP archive — local file header magic bytes are "PK\x03\x04"
    expect(bytes[0]).toBe(0x50) // P
    expect(bytes[1]).toBe(0x4b) // K
  })

  it("exportExamPdf returns bytes beginning with the PDF signature", async (ctx) => {
    if (!(await chromiumBinaryAvailable())) {
      ctx.skip()
      return
    }
    const layer = ExportServiceLive
    const program = Effect.gen(function*() {
      const service = yield* ExportService
      return yield* service.exportExamPdf(makeExam(), { variant: "soal" })
    })
    const bytes = await Effect.runPromise(program.pipe(Effect.provide(layer)))
    expect(bytes.length).toBeGreaterThan(0)
    const head = String.fromCharCode(...Array.from(bytes.slice(0, 4)))
    expect(head).toBe("%PDF")
  })

  it("shares one Chromium browser across concurrent first PDF exports", async (ctx) => {
    if (!(await chromiumLifecycleAvailable(ctx))) return
    const preexisting = browserMainPids()
    const runtime = ManagedRuntime.make(ExportServiceLive)
    const program = Effect.gen(function*() {
      const service = yield* ExportService
      return yield* Effect.all(
        [
          service.exportExamPdf(makeExam(), { variant: "soal" }),
          service.exportExamPdf(makeExam(), { variant: "kunci" })
        ],
        { concurrency: "unbounded" }
      )
    })
    try {
      const bytes = await runtime.runPromise(program)
      expect(bytes.map(pdfSignature)).toEqual(["%PDF", "%PDF"])
      const launched = browserMainPids().filter((pid) => !preexisting.includes(pid))
      expect(launched).toHaveLength(1)
    } finally {
      await runtime.dispose()
      killChromeDescendants()
    }
  }, 30_000)

  it("relaunches Chromium after the cached browser crashes", async (ctx) => {
    if (!(await chromiumLifecycleAvailable(ctx))) return
    const runtime = ManagedRuntime.make(ExportServiceLive)
    const program = Effect.gen(function*() {
      const service = yield* ExportService
      return yield* service.exportExamPdf(makeExam(), { variant: "soal" })
    })
    try {
      expect(pdfSignature(await runtime.runPromise(program))).toBe("%PDF")
      const mains = browserMainPids()
      expect(mains.length).toBeGreaterThan(0)
      for (const pid of mains) process.kill(pid, "SIGKILL")
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(pdfSignature(await runtime.runPromise(program))).toBe("%PDF")
    } finally {
      await runtime.dispose()
      killChromeDescendants()
    }
  }, 30_000)

  it("closes Chromium after the configured idle timeout and renders again on demand", async (ctx) => {
    if (!(await chromiumLifecycleAvailable(ctx))) return
    const previous = process.env["PDF_EXPORT_BROWSER_IDLE_MS"]
    process.env["PDF_EXPORT_BROWSER_IDLE_MS"] = "250"
    const runtime = ManagedRuntime.make(ExportServiceLive)
    const program = Effect.gen(function*() {
      const service = yield* ExportService
      return yield* service.exportExamPdf(makeExam(), { variant: "soal" })
    })
    try {
      expect(pdfSignature(await runtime.runPromise(program))).toBe("%PDF")
      expect(browserMainPids().length).toBeGreaterThan(0)
      expect(await waitForNoChrome(2500)).toBe(true)
      expect(pdfSignature(await runtime.runPromise(program))).toBe("%PDF")
    } finally {
      await runtime.dispose()
      if (previous === undefined) delete process.env["PDF_EXPORT_BROWSER_IDLE_MS"]
      else process.env["PDF_EXPORT_BROWSER_IDLE_MS"] = previous
      killChromeDescendants()
    }
  }, 30_000)

  it("closes Chromium when the export runtime is disposed", async (ctx) => {
    if (!(await chromiumLifecycleAvailable(ctx))) return
    const runtime = ManagedRuntime.make(ExportServiceLive)
    const program = Effect.gen(function*() {
      const service = yield* ExportService
      return yield* service.exportExamPdf(makeExam(), { variant: "soal" })
    })
    try {
      expect(pdfSignature(await runtime.runPromise(program))).toBe("%PDF")
      expect(browserMainPids().length).toBeGreaterThan(0)
      await runtime.dispose()
      expect(await waitForNoChrome(2500)).toBe(true)
    } finally {
      killChromeDescendants()
    }
  }, 30_000)
})

describe("ExportService browser lifecycle", () => {
  it("launches one browser for concurrent exports and closes it after the idle window", async () => {
    const launchGate = deferred<BrowserHandle>()
    const browser = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 80,
      launchBrowser: () => {
        launches += 1
        return launchGate.promise
      }
    }))
    try {
      const pending = runtime.runPromise(Effect.gen(function*() {
        const service = yield* ExportService
        return yield* Effect.all(
          [
            service.exportExamPdf(makeExam(), { variant: "soal" }),
            service.exportExamPdf(makeExam(), { variant: "kunci" })
          ],
          { concurrency: "unbounded" }
        )
      }))
      expect(await waitFor(() => launches === 1)).toBe(true)
      expect(launches).toBe(1)
      launchGate.resolve(browser.handle)
      const bytes = await pending
      expect(bytes.map(pdfSignature)).toEqual(["%PDF", "%PDF"])
      expect(launches).toBe(1)
      expect(browser.state.pages).toHaveLength(2)
      expect(browser.state.pages.every((page) => page.closed)).toBe(true)
      expect(browser.state.closeCalls).toBe(0)
      expect(await waitFor(() => browser.state.closeCalls === 1)).toBe(true)
    } finally {
      await runtime.dispose()
    }
  })

  it("closes the failed page and reuses a healthy browser after a render error", async () => {
    const browser = makeFakeBrowser()
    let pageOpens = 0
    const defaultNewPage = browser.handle.newPage
    browser.handle.newPage = async () => {
      pageOpens += 1
      const page = await defaultNewPage()
      if (pageOpens === 1) {
        page.setContent = async () => {
          throw new Error("render crashed")
        }
      }
      return page
    }
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return browser.handle
      }
    }))
    try {
      const failed = await runtime.runPromise(exportPdf().pipe(Effect.either))
      expect(failed._tag).toBe("Left")
      if (failed._tag === "Left") {
        expect(failed.left).toMatchObject({ _tag: "ExportError", reason: "Failed to render PDF from exam HTML" })
      }
      expect(browser.state.pages[0]?.closed).toBe(true)
      expect(browser.state.closeCalls).toBe(0)
      const bytes = await runtime.runPromise(exportPdf())
      expect(pdfSignature(bytes)).toBe("%PDF")
      expect(launches).toBe(1)
      expect(browser.state.pages[1]?.closed).toBe(true)
    } finally {
      await runtime.dispose()
    }
  })

  it("discards a disconnected browser after a render error and relaunches next time", async () => {
    const first = makeFakeBrowser()
    const defaultNewPage = first.handle.newPage
    first.handle.newPage = async () => {
      const page = await defaultNewPage()
      page.pdf = async () => {
        first.state.connected = false
        throw new Error("Target closed")
      }
      return page
    }
    const second = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return launches === 1 ? first.handle : second.handle
      }
    }))
    try {
      const failed = await runtime.runPromise(exportPdf().pipe(Effect.either))
      expect(failed._tag).toBe("Left")
      expect(first.state.closeCalls).toBe(1)
      expect(first.state.pages[0]?.closed).toBe(true)
      const bytes = await runtime.runPromise(exportPdf())
      expect(pdfSignature(bytes)).toBe("%PDF")
      expect(launches).toBe(2)
      expect(second.state.pages[0]?.closed).toBe(true)
    } finally {
      await runtime.dispose()
    }
  })

  it("closes the browser when opening a page fails and relaunches on the next export", async () => {
    const first = makeFakeBrowser()
    first.handle.newPage = async () => {
      throw new Error("browser crashed")
    }
    const second = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return launches === 1 ? first.handle : second.handle
      }
    }))
    try {
      const failed = await runtime.runPromise(exportPdf().pipe(Effect.either))
      expect(failed._tag).toBe("Left")
      if (failed._tag === "Left") {
        expect(failed.left).toMatchObject({ _tag: "ExportError", reason: "Failed to open browser page" })
      }
      expect(first.state.closeCalls).toBe(1)
      const bytes = await runtime.runPromise(exportPdf())
      expect(pdfSignature(bytes)).toBe("%PDF")
      expect(launches).toBe(2)
      expect(second.state.pages[0]?.closed).toBe(true)
    } finally {
      await runtime.dispose()
    }
  })

  it("retries launching on the next export after a launch failure", async () => {
    const browser = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        if (launches === 1) throw new Error("missing chromium")
        return browser.handle
      }
    }))
    try {
      const failed = await runtime.runPromise(exportPdf().pipe(Effect.either))
      expect(failed._tag).toBe("Left")
      if (failed._tag === "Left") {
        expect(failed.left).toMatchObject({ _tag: "ExportError", reason: "Failed to launch Chromium browser" })
      }
      const bytes = await runtime.runPromise(exportPdf())
      expect(pdfSignature(bytes)).toBe("%PDF")
      expect(launches).toBe(2)
    } finally {
      await runtime.dispose()
    }
  })

  it("relaunches after the cached browser disconnects between exports", async () => {
    const first = makeFakeBrowser()
    const second = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return launches === 1 ? first.handle : second.handle
      }
    }))
    try {
      expect(pdfSignature(await runtime.runPromise(exportPdf()))).toBe("%PDF")
      first.state.disconnected?.()
      expect(await waitFor(() => first.state.closeCalls === 1)).toBe(true)
      expect(pdfSignature(await runtime.runPromise(exportPdf()))).toBe("%PDF")
      expect(launches).toBe(2)
      expect(second.state.pages[0]?.closed).toBe(true)
    } finally {
      await runtime.dispose()
    }
  })

  it("closes an open browser when the service runtime is disposed", async () => {
    const browser = makeFakeBrowser()
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => browser.handle
    }))
    expect(pdfSignature(await runtime.runPromise(exportPdf()))).toBe("%PDF")
    expect(browser.state.closeCalls).toBe(0)
    await runtime.dispose()
    expect(browser.state.closeCalls).toBe(1)
  })

  it("keeps the browser open while an export is still in flight", async () => {
    const browser = makeFakeBrowser()
    const pdfGate = deferred<void>()
    const defaultNewPage = browser.handle.newPage
    browser.handle.newPage = async () => {
      const page = await defaultNewPage()
      page.pdf = async () => {
        await pdfGate.promise
        return new TextEncoder().encode("%PDF-fake")
      }
      return page
    }
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 30,
      launchBrowser: async () => browser.handle
    }))
    try {
      const pending = runtime.runPromise(exportPdf())
      await waitFor(() => browser.state.pages.length === 1)
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(browser.state.closeCalls).toBe(0)
      expect(browser.state.pages[0]?.closed).toBe(false)
      pdfGate.resolve()
      expect(pdfSignature(await pending)).toBe("%PDF")
      expect(await waitFor(() => browser.state.closeCalls === 1)).toBe(true)
      expect(browser.state.pages[0]?.closed).toBe(true)
    } finally {
      pdfGate.resolve()
      await runtime.dispose()
    }
  })

  it("waits for an idle close in progress before launching a new browser", async () => {
    const closeGate = deferred<void>()
    const first = makeFakeBrowser()
    first.handle.close = async () => {
      first.state.closeCalls += 1
      await closeGate.promise
    }
    const second = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 20,
      launchBrowser: async () => {
        launches += 1
        return launches === 1 ? first.handle : second.handle
      }
    }))
    try {
      expect(pdfSignature(await runtime.runPromise(exportPdf()))).toBe("%PDF")
      expect(await waitFor(() => first.state.closeCalls === 1)).toBe(true)
      const secondExport = runtime.runPromise(exportPdf())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(launches).toBe(1)
      closeGate.resolve()
      expect(pdfSignature(await secondExport)).toBe("%PDF")
      expect(launches).toBe(2)
      expect(second.state.pages[0]?.closed).toBe(true)
      expect(first.state.closeCalls).toBe(1)
    } finally {
      closeGate.resolve()
      await runtime.dispose()
    }
  })

  it("does not double-close a browser that disconnects while opening a page", async () => {
    const first = makeFakeBrowser()
    first.handle.newPage = async () => {
      first.state.disconnected?.()
      throw new Error("browser crashed")
    }
    const second = makeFakeBrowser()
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return launches === 1 ? first.handle : second.handle
      }
    }))
    try {
      const failed = await runtime.runPromise(exportPdf().pipe(Effect.either))
      expect(failed._tag).toBe("Left")
      expect(first.state.closeCalls).toBe(1)
      expect(pdfSignature(await runtime.runPromise(exportPdf()))).toBe("%PDF")
      expect(launches).toBe(2)
    } finally {
      await runtime.dispose()
    }
  })

  it("keeps a shared browser alive for a sibling export when opening a page fails", async () => {
    const first = makeFakeBrowser()
    const second = makeFakeBrowser()
    const siblingGate = deferred<void>()
    let siblingRendering = false
    let pageOpens = 0
    first.handle.newPage = async () => {
      pageOpens += 1
      if (pageOpens === 2) throw new Error("page open failed")
      const page: FakePage = {
        closed: false,
        content: null,
        setContent: async (html) => {
          page.content = html
        },
        pdf: async () => {
          siblingRendering = true
          await siblingGate.promise
          return new TextEncoder().encode("%PDF-fake")
        },
        close: async () => {
          page.closed = true
        }
      }
      first.state.pages.push(page)
      return page
    }
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return launches === 1 ? first.handle : second.handle
      }
    }))
    try {
      const sibling = runtime.runPromise(exportPdf())
      expect(await waitFor(() => siblingRendering)).toBe(true)
      const failed = await runtime.runPromise(exportPdf().pipe(Effect.either))
      expect(failed._tag).toBe("Left")
      if (failed._tag === "Left") {
        expect(failed.left).toMatchObject({ _tag: "ExportError", reason: "Failed to open browser page" })
      }
      expect(first.state.closeCalls).toBe(0)
      siblingGate.resolve()
      expect(pdfSignature(await sibling)).toBe("%PDF")
      expect(first.state.closeCalls).toBe(1)
      expect(first.state.pages[0]?.closed).toBe(true)
      expect(pdfSignature(await runtime.runPromise(exportPdf()))).toBe("%PDF")
      expect(launches).toBe(2)
      expect(second.state.pages[0]?.closed).toBe(true)
    } finally {
      siblingGate.resolve()
      await runtime.dispose()
    }
  })

  it("uses the Worker Browser Run binding without launching local Chromium", async () => {
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 60_000,
      launchBrowser: async () => {
        launches += 1
        return makeFakeBrowser().handle
      }
    }))
    setWorkerBrowserRun({
      quickAction: async (_action, input) => new Response(`%PDF-run:${input.html.length}`, { status: 200 })
    })
    try {
      const bytes = await runtime.runPromise(exportPdf())
      expect(new TextDecoder().decode(bytes).startsWith("%PDF-run:")).toBe(true)
      expect(launches).toBe(0)
    } finally {
      setWorkerBrowserRun(undefined)
      await runtime.dispose()
    }
  })

  it("caps concurrent local renders at two pages while sharing one browser", async () => {
    const browser = makeFakeBrowser()
    let active = 0
    let peak = 0
    const releases: Array<() => void> = []
    browser.handle.newPage = async () => {
      const page: FakePage = {
        closed: false,
        content: null,
        setContent: async (html) => {
          page.content = html
        },
        pdf: async () => {
          active += 1
          peak = Math.max(peak, active)
          await new Promise<void>((resolve) => {
            releases.push(() => {
              active -= 1
              resolve()
            })
          })
          return new TextEncoder().encode("%PDF-fake")
        },
        close: async () => {
          page.closed = true
        }
      }
      browser.state.pages.push(page)
      return page
    }
    let launches = 0
    const runtime = ManagedRuntime.make(makeExportServiceLive({
      idleTimeoutMs: 20,
      launchBrowser: async () => {
        launches += 1
        return browser.handle
      }
    }))
    try {
      const pending = runtime.runPromise(Effect.gen(function*() {
        const service = yield* ExportService
        return yield* Effect.all(
          Array.from({ length: 3 }, () => service.exportExamPdf(makeExam(), { variant: "soal" })),
          { concurrency: "unbounded" }
        )
      }))
      expect(await waitFor(() => releases.length === 2)).toBe(true)
      expect(peak).toBe(2)
      releases[0]!()
      releases[1]!()
      expect(await waitFor(() => releases.length === 3)).toBe(true)
      releases[2]!()
      const bytes = await pending
      expect(bytes.map(pdfSignature)).toEqual(["%PDF", "%PDF", "%PDF"])
      expect(launches).toBe(1)
      expect(browser.state.pages).toHaveLength(3)
      expect(browser.state.pages.every((page) => page.closed)).toBe(true)
    } finally {
      await runtime.dispose()
    }
  })
})
