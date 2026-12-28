import { type ExamWithQuestions, type ExportOptions, type PublicExamWithQuestions } from "@teacher-exam/shared"
import { Config, Context, Data, Effect, Layer } from "effect"
import { getWorkerBrowserRun, renderPdfWithBrowserRun } from "./export-browser-run.js"
import { isAllowedExportResourceUrl, MAX_CONCURRENT_PDF_RENDERS } from "./export-chromium-guard.js"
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
  readonly release: () => void
}

type BrowserLifecycle = {
  readonly acquireLease: () => Promise<BrowserLease>
  readonly dropBrowser: (handle: BrowserHandle) => Promise<void>
  readonly dispose: () => Promise<void>
}

function createBrowserLifecycle(
  launchBrowser: () => Promise<BrowserHandle>,
  idleTimeoutMs: number
): BrowserLifecycle {
  let browser: BrowserHandle | null = null
  let launchPromise: Promise<BrowserHandle> | null = null
  let closingPromise: Promise<void> | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let activeRenders = 0
  let disposed = false
  const closingByHandle = new WeakMap<BrowserHandle, Promise<void>>()

  const cancelIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  const closeHandle = (handle: BrowserHandle): Promise<void> => {
    const existing = closingByHandle.get(handle)
    if (existing !== undefined) return existing
    const promise = Promise.resolve()
      .then(() => handle.close())
      .catch(() => {
        // Closing a dead browser is best-effort; the cached handle is already dropped.
      })
    closingByHandle.set(handle, promise)
    closingPromise = promise
    void promise.then(() => {
      if (closingPromise === promise) closingPromise = null
    })
    return promise
  }

  const dropBrowser = (handle: BrowserHandle): Promise<void> => {
    if (browser === handle) {
      browser = null
      cancelIdleTimer()
    }
    return closeHandle(handle)
  }

  const startLaunch = (): Promise<BrowserHandle> => {
    const promise = (async (): Promise<BrowserHandle> => {
      try {
        const handle = await Promise.resolve().then(() => launchBrowser())
        if (disposed) {
          await dropBrowser(handle)
          throw new ExportError({ reason: "Export service is shutting down" })
        }
        handle.onDisconnect?.(() => {
          if (browser === handle) void dropBrowser(handle)
        })
        browser = handle
        return handle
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

  const getOrLaunch = async (): Promise<BrowserHandle> => {
    for (;;) {
      if (disposed) throw new ExportError({ reason: "Export service is shutting down" })
      if (closingPromise !== null) {
        await closingPromise
        continue
      }
      if (launchPromise !== null) return await launchPromise
      if (browser !== null) {
        if (browser.isConnected !== undefined && !browser.isConnected()) {
          await dropBrowser(browser)
          continue
        }
        return browser
      }
      return await startLaunch()
    }
  }

  const closeIdleBrowser = async () => {
    const handle = browser
    if (handle === null || activeRenders > 0 || disposed) return
    browser = null
    await closeHandle(handle)
  }

  const scheduleIdleClose = () => {
    cancelIdleTimer()
    if (disposed || activeRenders > 0 || browser === null) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      void closeIdleBrowser()
    }, idleTimeoutMs)
  }

  const acquireLease = async (): Promise<BrowserLease> => {
    if (disposed) throw new ExportError({ reason: "Export service is shutting down" })
    cancelIdleTimer()
    activeRenders += 1
    let released = false
    const release = () => {
      if (released) return
      released = true
      activeRenders -= 1
      if (activeRenders === 0) scheduleIdleClose()
    }
    try {
      const handle = await getOrLaunch()
      if (disposed) throw new ExportError({ reason: "Export service is shutting down" })
      return { browser: handle, release }
    } catch (error) {
      release()
      if (error instanceof ExportError) throw error
      throw new ExportError({ reason: "Failed to launch Chromium browser", cause: error })
    }
  }

  const dispose = async () => {
    disposed = true
    cancelIdleTimer()
    const handle = browser
    browser = null
    if (handle !== null) await closeHandle(handle)
    if (launchPromise !== null) {
      try {
        await launchPromise
      } catch {
        // The launch failure is already reported to its caller.
      }
    }
    while (closingPromise !== null) await closingPromise
  }

  return { acquireLease, dropBrowser, dispose }
}

export function makeExportServiceLive(options: ExportServiceOptions = {}) {
  return Layer.scoped(
    ExportService,
    Effect.gen(function*() {
      const envIdleTimeout = yield* Config.number("PDF_EXPORT_BROWSER_IDLE_MS").pipe(
        Config.orElse(() => Config.succeed(DEFAULT_BROWSER_IDLE_TIMEOUT_MS))
      )
      const configuredIdle = options.idleTimeoutMs ?? envIdleTimeout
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

      const dropIfDisconnected = (handle: BrowserHandle) =>
        Effect.suspend(() =>
          handle.isConnected !== undefined && !handle.isConnected()
            ? Effect.promise(() => lifecycle.dropBrowser(handle))
            : Effect.void
        )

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
                  (acquired) => Effect.sync(() => acquired.release())
                )
                const page = yield* Effect.acquireRelease(
                  Effect.tryPromise({
                    try: () => lease.browser.newPage(),
                    catch: (e) => new ExportError({ reason: "Failed to open browser page", cause: e })
                  }).pipe(Effect.tapError(() => Effect.promise(() => lifecycle.dropBrowser(lease.browser)))),
                  (opened) =>
                    Effect.tryPromise({ try: () => opened.close(), catch: () => undefined }).pipe(Effect.ignore)
                )
                return yield* Effect.tryPromise({
                  try: async () => {
                    await page.setContent(html)
                    return page.pdf(PDF_OPTIONS)
                  },
                  catch: (e) => new ExportError({ reason: "Failed to render PDF from exam HTML", cause: e })
                }).pipe(Effect.tapError(() => dropIfDisconnected(lease.browser)))
              })
            )
          })
        )

      const exportExamDocx = (
        exam: ExportExam,
        opts: ExportOptions
      ): Effect.Effect<Uint8Array, ExportError> =>
        Effect.tryPromise({
          try: () => renderExamDocx(exam, opts.variant),
          catch: (e) => new ExportError({ reason: "Failed to build DOCX document", cause: e })
        })

      return { exportExamPdf, exportExamDocx }
    })
  )
}

export const ExportServiceLive = makeExportServiceLive()
