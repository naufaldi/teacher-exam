import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { setTimeout as sleep } from "node:timers/promises"
import type { Browser, BrowserContext, Locator, Page } from "playwright"
import type { FakeAiCall } from "./fake-openai"

export interface Suite {
  baseUrl: string
  aiCalls: ReadonlyArray<FakeAiCall>
  /** Opens a page in a fresh browser context with no cookies. */
  newPage: (name: string) => Promise<Page>
  step: (name: string, run: () => Promise<void>) => Promise<void>
}

export type Spec = (suite: Suite) => Promise<void>

/** Retries `check` until it stops throwing or the timeout passes. */
export async function eventually<A>(check: () => Promise<A>, timeout = 15_000): Promise<A> {
  const deadline = Date.now() + timeout
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() > deadline) throw error
      await sleep(200)
    }
  }
}

/** Waits for the first visible match of `locator` and returns it. */
export async function visible(locator: Locator, timeout = 15_000): Promise<Locator> {
  const first = locator.filter({ visible: true }).first()
  await first.waitFor({ state: "visible", timeout })
  return first
}

/** Runs one spec against isolated browser contexts, keeping screenshots and traces when it fails. */
export async function runSpec(
  browser: Browser,
  spec: Spec,
  options: { name: string; baseUrl: string; aiCalls: ReadonlyArray<FakeAiCall>; artifacts: string }
): Promise<void> {
  const contexts: Array<{ name: string; context: BrowserContext; page: Page }> = []
  const pageErrors: Array<string> = []
  const assertNoPageErrors = () => assert.deepEqual(pageErrors, [], "uncaught page errors")

  const suite: Suite = {
    baseUrl: options.baseUrl,
    aiCalls: options.aiCalls,
    newPage: async (name) => {
      const context = await browser.newContext({
        baseURL: options.baseUrl,
        viewport: { width: 1280, height: 900 },
        locale: "id-ID",
        timezoneId: "Asia/Jakarta",
        acceptDownloads: true
      })
      await context.tracing.start({ screenshots: true, snapshots: true })
      context.on("page", (page) => page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.stack}`)))
      context.setDefaultTimeout(20_000)
      const page = await context.newPage()
      contexts.push({ name, context, page })
      return page
    },
    step: async (name, run) => {
      const started = Date.now()
      try {
        await run()
        assertNoPageErrors()
      } catch (error) {
        process.stdout.write(`  FAIL ${name}\n`)
        throw error
      }
      process.stdout.write(`  ok   ${name} (${Date.now() - started}ms)\n`)
    }
  }

  try {
    await spec(suite)
    assertNoPageErrors()
    for (const { context } of contexts) await context.tracing.stop()
  } catch (error) {
    await mkdir(options.artifacts, { recursive: true })
    for (const { context, name, page } of contexts) {
      const file = path.join(options.artifacts, `${options.name}-${name}`)
      await page.screenshot({ path: `${file}.png`, fullPage: true }).catch(() => undefined)
      await context.tracing.stop({ path: `${file}.trace.zip` }).catch(() => undefined)
    }
    if (pageErrors.length > 0) process.stderr.write(`Page errors:\n${pageErrors.join("\n")}\n`)
    throw error
  } finally {
    for (const { context } of contexts) await context.close()
  }
}
