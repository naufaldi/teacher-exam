const unavailable = "Playwright cannot run on Cloudflare Workers. Bind Browser Run as BROWSER for PDF export."

export const chromium = {
  launch: (): Promise<never> => Promise.reject(new Error(unavailable))
}
