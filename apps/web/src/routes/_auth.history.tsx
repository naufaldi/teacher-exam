import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { type Exam, semesterStartFor } from "@teacher-exam/shared"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingSpinner
} from "@teacher-exam/ui"
import { Either } from "effect"
import { useMemo, useState } from "react"
import {
  HistoryEmpty,
  type HistoryFilters,
  HistoryHeader,
  HistoryPaginationFooter,
  HistoryToolbar,
  INITIAL_HISTORY_FILTERS
} from "../components/history/index.js"
import {
  ExamListDialogs,
  examToSheetRow,
  SheetTable,
  type SheetTableRow,
  useSheetPreview,
  useSheetTableHandlers
} from "../components/sheet/index.js"
import { fixedError, useToastAction } from "../hooks/use-action.js"
import { useApiData } from "../hooks/use-api-data.js"
import { useDuplicateExam } from "../hooks/use-duplicate-exam.js"
import { ApiClientError } from "../lib/api-errors.js"
import { api } from "../lib/api.js"
import { serverErrorOr } from "../lib/server-error.js"

export const Route = createFileRoute("/_auth/history")({
  component: HistoryPage
})

const DAY_MS = 24 * 60 * 60 * 1000
const NO_EXAMS: ReadonlyArray<Exam> = []
const time = (exam: Exam) => new Date(exam.createdAt).getTime()

const COMPARATORS: Record<HistoryFilters["sort"], (a: Exam, b: Exam) => number> = {
  terbaru: (a, b) => time(b) - time(a),
  terlama: (a, b) => time(a) - time(b),
  judul: (a, b) => a.title.localeCompare(b.title, "id-ID")
}

function withinPeriod(exam: Exam, period: HistoryFilters["period"]): boolean {
  if (period === "all") return true
  const now = Date.now()
  if (period === "this_semester") return time(exam) >= semesterStartFor(new Date(now)).getTime()
  return now - time(exam) <= (period === "7d" ? 7 : 30) * DAY_MS
}

const matches = (filter: string, value: string | null) => filter === "all" || filter === value

async function loadExams() {
  return Either.mapLeft(
    await api.exams.list(),
    (err) => new ApiClientError({ message: serverErrorOr("Gagal memuat data")(err), code: "UNKNOWN", status: 0 })
  )
}

function HistoryPage() {
  const navigate = useNavigate()
  const action = useToastAction()
  const duplicate = useDuplicateExam()
  const sheetPreview = useSheetPreview()
  const { data, error, loading, reload, update } = useApiData(loadExams)
  const exams = data ?? NO_EXAMS
  const [filters, setFilters] = useState(INITIAL_HISTORY_FILTERS)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(8)
  const [shareSheet, setShareSheet] = useState<{ examId: string; title: string; publicUrl: string } | null>(null)

  const { grade, period, query, sort, status, subject } = filters
  const q = query.trim().toLowerCase()
  const filtered = useMemo(
    () =>
      exams
        .filter((exam) =>
          matches(status, exam.status) && matches(subject, exam.subject) && matches(grade, String(exam.grade)) &&
          withinPeriod(exam, period) &&
          (!q || `${exam.title} ${exam.topics.join(" ")}`.toLowerCase().includes(q))
        )
        .sort(COMPARATORS[sort]),
    [exams, status, subject, grade, period, q, sort]
  )
  const isFiltered = [status, subject, grade, period].some((value) => value !== "all") || q !== ""

  const applyFilters = (next: HistoryFilters) => {
    setFilters(next)
    setPage(1)
  }
  const reset = () => applyFilters(INITIAL_HISTORY_FILTERS)

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)))
  if (safePage !== page) setPage(safePage)
  const visibleRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize).map((exam) => examToSheetRow(exam))

  const withExam = (handle: (exam: Exam) => unknown) => (row: SheetTableRow) => {
    const exam = exams.find((e) => e.id === row.id)
    if (exam) void handle(exam)
  }

  const sheetHandlers = useSheetTableHandlers({
    preview: sheetPreview.openPreview,
    duplicate: withExam(duplicate.openFor),
    delete: ({ id }) =>
      void action.run(() => api.exams.remove(id), {
        success: "Lembar berhasil dihapus",
        error: serverErrorOr("Gagal menghapus lembar"),
        onSuccess: () => update((prev) => prev.filter((e) => e.id !== id))
      }),
    share: withExam((exam) =>
      action.run(() => api.exams.share(exam.id), {
        error: serverErrorOr("Gagal membuat link publik"),
        onSuccess: (share) =>
          setShareSheet({
            examId: exam.id,
            title: exam.title,
            publicUrl: `${window.location.origin}${share.publicUrlPath}`
          })
      })
    )
  })

  if (loading) return <LoadingSpinner message="Memuat riwayat lembar ujian..." />

  if (error !== null) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="bg-bg-surface border border-border-default rounded-md p-8 text-center max-w-sm">
          <p className="text-body text-danger-fg mb-4">{error}</p>
          <Button variant="secondary" size="md" onClick={() => void reload(true)}>
            Coba lagi
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <section className="animate-fade-up-stagger" style={{ "--index": 0 } as React.CSSProperties}>
        <HistoryHeader exams={exams} />
      </section>

      <section className="space-y-4 animate-fade-up-stagger" style={{ "--index": 1 } as React.CSSProperties}>
        <HistoryToolbar
          filters={filters}
          isFiltered={isFiltered}
          matchCount={filtered.length}
          totalCount={exams.length}
          onChange={applyFilters}
          onReset={reset}
        />

        {filtered.length === 0 ?
          (
            <HistoryEmpty
              variant={exams.length === 0 ? "truly-empty" : "no-match"}
              onReset={reset}
              onGenerate={() => void navigate({ to: "/generate" })}
            />
          ) :
          (
            <>
              <SheetTable
                variant="history"
                rows={visibleRows}
                onRenamed={(id, title) => update((prev) => prev.map((e) => (e.id === id ? { ...e, title } : e)))}
                handlers={sheetHandlers}
              />
              <HistoryPaginationFooter
                shown={visibleRows.length}
                page={safePage}
                pageSize={pageSize}
                totalItems={filtered.length}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size)
                  setPage(1)
                }}
              />
            </>
          )}
      </section>

      <ExamListDialogs duplicate={duplicate} sheetPreview={sheetPreview} />

      <Dialog open={shareSheet !== null} onOpenChange={(open) => !open && setShareSheet(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bagikan lembar</DialogTitle>
            <DialogDescription>{shareSheet ? shareSheet.title : "Link publik lembar ujian."}</DialogDescription>
          </DialogHeader>
          {shareSheet && (
            <div className="flex flex-col gap-3">
              <p className="text-body-sm text-text-secondary break-all">{shareSheet.publicUrl}</p>
              <Button asChild variant="primary" size="md" className="w-full">
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(shareSheet.publicUrl)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Kirim lewat WhatsApp
                </a>
              </Button>
              <Button
                variant="secondary"
                size="md"
                className="w-full"
                onClick={() =>
                  void action.run(() => window.navigator.clipboard.writeText(shareSheet.publicUrl), {
                    success: "Link publik berhasil disalin",
                    error: fixedError("Gagal menyalin link")
                  })}
              >
                Salin link
              </Button>
              <Button
                variant="secondary"
                size="md"
                className="w-full"
                onClick={() =>
                  void action.run(() => api.exams.unshare(shareSheet.examId), {
                    success: "Link publik dinonaktifkan",
                    error: serverErrorOr("Gagal menonaktifkan link publik"),
                    onSuccess: () => setShareSheet(null)
                  })}
              >
                Nonaktifkan link
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
