import type { PdfUploadDetail, PdfUploadSummary } from "@teacher-exam/shared"
import { Either } from "effect"
import { useEffect, useState } from "react"
import type { PdfPageGap } from "../components/generate/pdf-page-gap.js"
import { RateLimitedClientError } from "../lib/api-errors.js"
import { api, unwrapApiEither } from "../lib/api.js"
import { pdfSummaryOf } from "../lib/generate-prefill.js"

const PDF_POLL_DELAYS_MS = [2_000, 2_000, 2_000, 2_000, 2_000, 12_000, 12_000, 13_000, 13_000]
const PDF_READY_POLL_TIMEOUT_MS = 60_000

type Selection = { file: File | null; id: string | null; item: PdfUploadSummary | null }
type PageGaps = Readonly<Record<string, PdfPageGap>>
type Sleep = (ms: number) => Promise<void>

const EMPTY: Selection = { file: null, id: null, item: null }

function withPageGap(gaps: PageGaps, { id, pageCount, pagesWithoutText }: PdfUploadDetail): PageGaps {
  if (pageCount === undefined || pagesWithoutText === undefined || pagesWithoutText.length === 0) return gaps
  return { ...gaps, [id]: { pageCount, pages: pagesWithoutText } }
}

/** Outcome of preparing the chosen PDF for generation. */
export type PreparedPdf = { id: string } | { failure: string } | null

/** Holds the PDF chosen for Generate and the teacher's PDF library, refreshing pending items while `enabled`. */
export function usePdfLibrary(enabled: boolean, prefilled: PdfUploadDetail | undefined) {
  const [source, setSource] = useState<"upload" | "library">(prefilled ? "library" : "upload")
  const [selection, setSelection] = useState<Selection>(
    prefilled ? { file: null, id: prefilled.id, item: pdfSummaryOf(prefilled) } : EMPTY
  )
  const [library, setLibrary] = useState<{ items: ReadonlyArray<PdfUploadSummary>; loading: boolean }>({
    items: [],
    loading: false
  })
  const [pageGaps, setPageGaps] = useState<PageGaps>(prefilled ? withPageGap({}, prefilled) : {})
  const { file, id, item } = selection

  useEffect(() => {
    if (!enabled || source !== "library") return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    let attempt = 0
    setLibrary((prev) => ({ ...prev, loading: true }))
    const load = async () => {
      const result = await api.pdfUploads.list()
      if (cancelled) return
      let delay = PDF_POLL_DELAYS_MS[attempt] ?? 15_000
      if (Either.isRight(result)) {
        const { items } = result.right
        setLibrary({ items, loading: false })
        if (!items.some((entry) => entry.status === "processing" || entry.status === "uploaded")) return
      } else if (attempt === 0) {
        setLibrary({ items: [], loading: false })
        return
      } else if (result.left instanceof RateLimitedClientError) {
        delay = Math.max(delay, result.left.retryAfterSec * 1000)
      }
      attempt++
      timer = setTimeout(() => void load(), delay)
    }
    void load()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [enabled, source])

  const rememberPages = (detail: PdfUploadDetail) => setPageGaps((prev) => withPageGap(prev, detail))
  const loadPages = async (pdfId: string) => {
    const result = await api.pdfUploads.get(pdfId)
    if (Either.isRight(result)) rememberPages(result.right)
  }
  const markUploaded = (pdfId: string) => setSelection((prev) => ({ ...prev, id: pdfId }))

  /** Uploads the chosen file if needed and waits until it is processed; `null` once `isCurrent` turns false. */
  const prepare = async (sleep: Sleep, isCurrent: () => boolean): Promise<PreparedPdf> => {
    if (item?.status === "ready") return { id: item.id }
    let pdfId = id
    if (pdfId === null) {
      if (file === null) return null
      const upload = await api.pdfUploads.create(file)
      if (!isCurrent()) return null
      const created = unwrapApiEither(upload)
      markUploaded(created.id)
      if (created.status === "ready") {
        void loadPages(created.id)
        return { id: created.id }
      }
      pdfId = created.id
    }
    const deadline = Date.now() + PDF_READY_POLL_TIMEOUT_MS
    for (const delay of PDF_POLL_DELAYS_MS) {
      await sleep(Math.min(delay, deadline - Date.now()))
      const result = await api.pdfUploads.get(pdfId)
      if (!isCurrent()) return null
      const detail = unwrapApiEither(result)
      if (detail.status === "ready") {
        rememberPages(detail)
        return { id: pdfId }
      }
      if (detail.status === "failed") {
        return { failure: detail.errorMessage ?? "PDF gagal diproses. Upload ulang atau gunakan PDF lain." }
      }
      if (Date.now() >= deadline) break
    }
    return { failure: "PDF masih diproses setelah 60 detik. Coba lagi tanpa mengunggah ulang." }
  }

  const remove = async (pdfId: string) => {
    await api.pdfUploads.remove(pdfId)
    setLibrary((prev) => ({ ...prev, items: prev.items.filter((entry) => entry.id !== pdfId) }))
    if (item?.id === pdfId) setSelection(EMPTY)
  }

  return {
    source,
    setSource,
    file,
    id,
    item,
    library,
    label: file?.name ?? item?.filename ?? null,
    chosen: file !== null || id !== null,
    pageGap: id !== null ? pageGaps[id] : undefined,
    markUploaded,
    prepare,
    remove,
    chooseFile: (next: File | null) => setSelection({ ...EMPTY, file: next }),
    chooseItem: (next: PdfUploadSummary) => {
      setSelection({ file: null, id: next.id, item: next })
      void loadPages(next.id)
    },
    reset: () => {
      setSelection(EMPTY)
      setSource("upload")
    }
  }
}

export type PdfLibrary = ReturnType<typeof usePdfLibrary>
