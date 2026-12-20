export const MAX_CONCURRENT_PDF_RENDERS = 2

export function isAllowedExportResourceUrl(url: string): boolean {
  return url === "about:blank" || url.startsWith("data:")
}
