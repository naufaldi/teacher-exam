import { Schema } from "effect"

export type BrowserRunBinding = {
  quickAction: (
    action: "pdf" | "content",
    input: {
      html: string
      addScriptTag?: Array<{ content: string }>
      waitForSelector?: { selector: string; timeout: number }
    }
  ) => Promise<Response>
}

const ContentResponseSchema = Schema.Struct({ result: Schema.String })

/** Loads HTML in Browser Run, runs a script and returns the resulting page HTML. */
export async function runScriptWithBrowserRun(
  browser: BrowserRunBinding,
  html: string,
  script: string,
  doneSelector: string
): Promise<string> {
  const response = await browser.quickAction("content", {
    html,
    addScriptTag: [{ content: script }],
    waitForSelector: { selector: doneSelector, timeout: 15_000 }
  })
  if (!response.ok) {
    throw new Error(`Browser Run content failed with status ${response.status}`)
  }
  return Schema.decodeUnknownSync(ContentResponseSchema)(await response.json()).result
}

export async function renderPdfWithBrowserRun(
  browser: BrowserRunBinding,
  html: string
): Promise<Uint8Array> {
  const response = await browser.quickAction("pdf", { html })
  if (!response.ok) {
    throw new Error(`Browser Run PDF failed with status ${response.status}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

let workerBrowser: BrowserRunBinding | undefined

export function setWorkerBrowserRun(browser: BrowserRunBinding | undefined): void {
  workerBrowser = browser
}

export function getWorkerBrowserRun(): BrowserRunBinding | undefined {
  return workerBrowser
}
