import { type ExamWithQuestions, type ExportOptions, type PublicExamWithQuestions } from "@teacher-exam/shared"
import { Context, Data, Effect, Layer } from "effect"
import { getWorkerBrowserRun, renderPdfWithBrowserRun, runScriptWithBrowserRun } from "./export-browser-run.js"
import { isAllowedExportResourceUrl, MAX_CONCURRENT_PDF_RENDERS } from "./export-chromium-guard.js"
import {
  RASTER_DONE_SELECTOR,
  RASTER_SCRIPT,
  type Rasterize,
  rasterPageHtml,
  readRasterResults
} from "./export-docx-images.js"
import { renderExamDocx } from "./export-docx.js"
import { renderExamHtml } from "./export-render.js"

export class ExportError extends Data.TaggedError("ExportError")<{
  reason: string
  cause?: unknown
}> {}

type ExportExam = ExamWithQuestions | PublicExamWithQuestions

export interface ExportServiceApi {
  readonly exportExamPdf: (
    exam: ExportExam,
    opts: ExportOptions
  ) => Effect.Effect<Uint8Array, ExportError>
  readonly exportExamDocx: (
    exam: ExportExam,
    opts: ExportOptions
  ) => Effect.Effect<Uint8Array, ExportError>
}

export class ExportService extends Context.Tag("ExportService")<
  ExportService,
  ExportServiceApi
>() {}

export type BrowserPage = {
  setContent: (html: string) => Promise<void>
  pdf: (opts: {
    format: "A4"
    printBackground: boolean
    margin: { top: string; bottom: string; left: string; right: string }
  }) => Promise<Uint8Array>
  /** Runs a script in the page and returns the resulting HTML. */
  runScript?: (script: string) => Promise<string>
  close: () => Promise<void>
}

export type BrowserHandle = {
  close: () => Promise<void>
  newPage: () => Promise<BrowserPage>
  isConnected?: () => boolean
  onDisconnect?: (listener: () => void) => void
}

export interface ExportServiceOptions {
  readonly launchBrowser?: () => Promise<BrowserHandle>
  readonly idleTimeoutMs?: number
}

const DEFAULT_BROWSER_IDLE_TIMEOUT_MS = 60_000
const PDF_OPTIONS = {
  format: "A4",
  printBackground: true,
  margin: { top: "12mm", bottom: "12mm", left: "14mm", right: "14mm" }
} as const

const loadPlaywright = async () => {
  try {
    return (await import("playwright")).chromium
  } catch (e) {
    throw new ExportError({ reason: "Playwright module not available", cause: e })
  }
}

const launchPlaywright = async (): Promise<BrowserHandle> => {
  const chromium = await loadPlaywright()
  try {
    const browser = await chromium.launch({ headless: true })
    return {
      close: () => browser.close(),
      isConnected: () => browser.isConnected(),
      onDisconnect: (listener) => {
        browser.on("disconnected", listener)
      },
      newPage: async () => {
        const page = await browser.newPage({ javaScriptEnabled: false })
        await page.route("**/*", (route) => {
          if (isAllowedExportResourceUrl(route.request().url())) {
            return route.continue()
          }
          return route.abort()
        })
        return {
          setContent: (html) => page.setContent(html, { waitUntil: "load" }),
          pdf: (opts) => page.pdf(opts),
          runScript: async (script) => {
            await page.evaluate(script)
            return page.content()
          },
          close: () => page.close()
        }
      }
    }
  } catch (e) {
    throw new ExportError({ reason: "Failed to launch Chromium browser", cause: e })
  }
}

type BrowserLease = {
  readonly browser: BrowserHandle
  readonly retire: () => Promise<void>
  readonly release: () => Promise<void>
}

type BrowserLifecycle = {
  readonly acquireLease: () => Promise<BrowserLease>
  readonly dispose: () => Promise<void>
}

type BrowserRecord = {
  readonly handle: BrowserHandle
  active: number
  retired: boolean
  closing: Promise<void> | null
}

function createBrowserLifecycle(
  launchBrowser: () => Promise<BrowserHandle>,
  idleTimeoutMs: number
): BrowserLifecycle {
  let current: BrowserRecord | null = null
  let launchPromise: Promise<BrowserRecord> | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let activeLeases = 0
  let disposed = false
  const records = new Set<BrowserRecord>()

  const cancelIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  const closeRecord = (record: BrowserRecord): Promise<void> => {
    if (record.closing !== null) return record.closing
    const closing = (async () => {
      try {
        await Promise.resolve().then(() => record.handle.close())
      } catch {
        // Closing a dead browser is best-effort; the record is already detached.
      } finally {
        records.delete(record)
      }
    })()
    record.closing = closing
    return closing
  }

  const retireRecord = (record: BrowserRecord): Promise<void> => {
    record.retired = true
    if (current === record) {
      current = null
      cancelIdleTimer()
    }
    if (record.active === 0) return closeRecord(record)
    return Promise.resolve()
  }

  const startLaunch = (): Promise<BrowserRecord> => {
    const promise = (async (): Promise<BrowserRecord> => {
      try {
        const handle = await Promise.resolve().then(() => launchBrowser())
        const record: BrowserRecord = { handle, active: 0, retired: false, closing: null }
        if (disposed) {
          record.retired = true
          await closeRecord(record)
          throw new ExportError({ reason: "Export service is shutting down" })
        }
        handle.onDisconnect?.(() => {
          void retireRecord(record)
        })
        records.add(record)
        current = record
        return record
      } catch (error) {
        if (error instanceof ExportError) throw error
        throw new ExportError({ reason: "Failed to launch Chromium browser", cause: error })
      }
    })()
    launchPromise = promise
    const clear = () => {
      if (launchPromise === promise) launchPromise = null
    }
    promise.then(clear, clear)
    return promise
  }

  const pendingClose = (): Promise<void> | null => {
    for (const record of records) {
      if (record.closing !== null) return record.closing
    }
    return null
  }

  const getOrLaunch = async (): Promise<BrowserRecord> => {
    for (;;) {
      if (disposed) throw new ExportError({ reason: "Export service is shutting down" })
      const closing = pendingClose()
      if (closing !== null) {
        await closing
        continue
      }
      if (launchPromise !== null) return await launchPromise
      if (current !== null) {
        if (current.handle.isConnected !== undefined && !current.handle.isConnected()) {
          await retireRecord(current)
          continue
        }
        return current
      }
      return await startLaunch()
    }
  }

  const scheduleIdleClose = () => {
    cancelIdleTimer()
    const record = current
    if (disposed || activeLeases > 0 || record === null || record.retired || record.active > 0) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      const idle = current
      if (idle === null || activeLeases > 0 || disposed || idle.retired || idle.active > 0) return
      void retireRecord(idle)
    }, idleTimeoutMs)
  }

  const acquireLease = async (): Promise<BrowserLease> => {
    if (disposed) throw new ExportError({ reason: "Export service is shutting down" })
    cancelIdleTimer()
    activeLeases += 1
    let record: BrowserRecord | null = null
    let released = false
    const release = async (): Promise<void> => {
      if (released) return
      released = true
      activeLeases -= 1
      if (record !== null) {
        const held = record
        held.active -= 1
        if (held.active === 0 && held.retired) {
          await closeRecord(held)
        }
      }
      if (activeLeases === 0) scheduleIdleClose()
    }
    try {
      for (;;) {
        const candidate = await getOrLaunch()
        if (candidate.retired || candidate.closing !== null) continue
        record = candidate
        candidate.active += 1
        if (disposed) throw new ExportError({ reason: "Export service is shutting down" })
        return {
          browser: candidate.handle,
          retire: () => retireRecord(candidate),
          release
        }
      }
    } catch (error) {
      await release()
      if (error instanceof ExportError) throw error
      throw new ExportError({ reason: "Failed to launch Chromium browser", cause: error })
    }
  }

  const dispose = async () => {
    disposed = true
    cancelIdleTimer()
    if (current !== null) {
      current.retired = true
      current = null
    }
    if (launchPromise !== null) {
      try {
        await launchPromise
      } catch {
        // The launch failure is already reported to its caller.
      }
    }
    const pending: Array<Promise<void>> = []
    for (const record of [...records]) {
      record.retired = true
      pending.push(closeRecord(record))
    }
    await Promise.all(pending)
  }

  return { acquireLease, dispose }
}

export function makeExportServiceLive(options: ExportServiceOptions = {}) {
  return Layer.scoped(
    ExportService,
    Effect.gen(function*() {
      const configuredIdle = options.idleTimeoutMs ?? DEFAULT_BROWSER_IDLE_TIMEOUT_MS
      const idleTimeoutMs = Number.isFinite(configuredIdle) && configuredIdle >= 0
        ? Math.floor(configuredIdle)
        : DEFAULT_BROWSER_IDLE_TIMEOUT_MS
      const lifecycle = createBrowserLifecycle(options.launchBrowser ?? launchPlaywright, idleTimeoutMs)
      yield* Effect.addFinalizer(() =>
        Effect.tryPromise({ try: () => lifecycle.dispose(), catch: () => undefined }).pipe(Effect.ignore)
      )
      const pdfSlots = yield* Effect.makeSemaphore(MAX_CONCURRENT_PDF_RENDERS)
      const acquireLeaseEffect = Effect.tryPromise({
        try: () => lifecycle.acquireLease(),
        catch: (e) =>
          e instanceof ExportError
            ? e
            : new ExportError({ reason: "Failed to launch Chromium browser", cause: e })
      })

      const exportExamPdf = (
        exam: ExportExam,
        opts: ExportOptions
      ): Effect.Effect<Uint8Array, ExportError> =>
        pdfSlots.withPermits(1)(
          Effect.gen(function*() {
            const html = renderExamHtml(exam, opts.variant)
            const browserRun = getWorkerBrowserRun()
            if (browserRun !== undefined) {
              return yield* Effect.tryPromise({
                try: () => renderPdfWithBrowserRun(browserRun, html),
                catch: (e) => new ExportError({ reason: "Failed to render PDF with Browser Run", cause: e })
              })
            }
            return yield* Effect.scoped(
              Effect.gen(function*() {
                const lease = yield* Effect.acquireRelease(
                  acquireLeaseEffect,
                  (acquired) => Effect.promise(() => acquired.release())
                )
                const page = yield* Effect.acquireRelease(
                  Effect.tryPromise({
                    try: () => lease.browser.newPage(),
                    catch: (e) => new ExportError({ reason: "Failed to open browser page", cause: e })
                  }).pipe(Effect.tapError(() => Effect.promise(() => lease.retire()))),
                  (opened) =>
                    Effect.tryPromise({ try: () => opened.close(), catch: () => undefined }).pipe(Effect.ignore)
                )
                return yield* Effect.tryPromise({
                  try: async () => {
                    await page.setContent(html)
                    return page.pdf(PDF_OPTIONS)
                  },
                  catch: (e) => new ExportError({ reason: "Failed to render PDF from exam HTML", cause: e })
                }).pipe(
                  Effect.tapError(() =>
                    Effect.suspend(() =>
                      lease.browser.isConnected !== undefined && !lease.browser.isConnected()
                        ? Effect.promise(() => lease.retire())
                        : Effect.void
                    )
                  )
                )
              })
            )
          })
        )

      const rasterizeLocally = async (html: string): Promise<string> => {
        const lease = await lifecycle.acquireLease()
        try {
          const page = await lease.browser.newPage().catch(async (e: unknown) => {
            await lease.retire()
            throw e
          })
          try {
            if (page.runScript === undefined) return ""
            await page.setContent(html)
            return await page.runScript(RASTER_SCRIPT)
          } finally {
            await page.close().catch(() => undefined)
          }
        } finally {
          await lease.release()
        }
      }

      const rasterize: Rasterize = async (fragments) => {
        const html = rasterPageHtml(fragments)
        const browserRun = getWorkerBrowserRun()
        const output = await Effect.runPromise(
          pdfSlots.withPermits(1)(Effect.tryPromise({
            try: () =>
              browserRun !== undefined
                ? runScriptWithBrowserRun(browserRun, html, RASTER_SCRIPT, RASTER_DONE_SELECTOR)
                : rasterizeLocally(html),
            catch: (e) => new ExportError({ reason: "Failed to rasterize DOCX images", cause: e })
          })).pipe(
            Effect.timeout("20 seconds"),
            Effect.catchAll(() => Effect.as(Effect.logWarning("export_rasterize_failed"), ""))
          )
        )
        return readRasterResults(output)
      }

      const exportExamDocx = (
        exam: ExportExam,
        opts: ExportOptions
      ): Effect.Effect<Uint8Array, ExportError> =>
        Effect.tryPromise({
          try: () => renderExamDocx(exam, opts.variant, rasterize),
          catch: (e) => new ExportError({ reason: "Failed to build DOCX document", cause: e })
        })

      return { exportExamPdf, exportExamDocx }
    })
  )
}

export const ExportServiceLive = makeExportServiceLive()
