export type BrowserRunBinding = {
  quickAction: (
    action: "pdf",
    input: { html: string }
  ) => Promise<Response>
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
