import { AlertTriangle } from "lucide-react"

export interface PdfPageGap {
  readonly pages: ReadonlyArray<number>
  readonly pageCount: number
}

const TITLE = "Sebagian halaman PDF tidak terbaca"
const EXPLANATION = "tidak memiliki cukup teks yang bisa dibaca. Isinya mungkin tidak dipakai untuk membuat soal. " +
  "Halaman seperti ini bisa kosong, berupa gambar, atau hasil scan."

function formatPages(pages: ReadonlyArray<number>): string {
  const ranges: Array<{ start: number; end: number }> = []
  for (const page of pages) {
    const last = ranges[ranges.length - 1]
    if (last !== undefined && page === last.end + 1) {
      last.end = page
    } else {
      ranges.push({ start: page, end: page })
    }
  }
  const labels = ranges.map(({ end, start }) => start === end ? String(start) : `${start}–${end}`)
  const tail = labels.pop() ?? ""
  return labels.length === 0 ? tail : `${labels.join(", ")} dan ${tail}`
}

export function PdfPageGapNotice({ gap }: { gap: PdfPageGap }) {
  return (
    <div
      role="status"
      data-testid="pdf-page-gap"
      className="flex items-start gap-2 rounded-sm border border-warning-border bg-warning-bg px-3 py-2 text-body-sm text-warning-fg"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">{TITLE}</p>
        <p>
          <span className="font-medium">Halaman {formatPages(gap.pages)}</span>
          {` (${gap.pages.length} dari ${gap.pageCount} halaman) ${EXPLANATION}`}
        </p>
      </div>
    </div>
  )
}
