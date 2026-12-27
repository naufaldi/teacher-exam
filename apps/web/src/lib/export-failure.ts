import { NetworkClientError } from "./api-errors.js"

export function exportFailureMessage(label: string, err: unknown): string {
  const reason = err instanceof NetworkClientError
    ? "Periksa koneksi internet lalu coba lagi."
    : err instanceof Error && err.message.trim() !== ""
    ? err.message
    : "Coba lagi sebentar lagi."
  return `Gagal mengunduh ${label}. ${reason}`
}
