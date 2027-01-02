import { useNavigate } from "@tanstack/react-router"
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingSpinner
} from "@teacher-exam/ui"
import { lazy, Suspense } from "react"
import { useApiData } from "../../hooks/use-api-data.js"
import { api } from "../../lib/api.js"

const loadQuestions = () => import("./sheet-preview-questions.js")
const SheetPreviewQuestions = lazy(() => loadQuestions().then((mod) => ({ default: mod.SheetPreviewQuestions })))

const loadingFallback = (
  <div className="flex justify-center py-12">
    <LoadingSpinner />
  </div>
)

interface SheetPreviewDialogProps {
  examId: string | null
  title?: string | undefined
  onClose: () => void
  showPrintFooter?: boolean
}

/** Modal preview of a sheet's accepted questions; open while `examId` is set. */
export function SheetPreviewDialog({ examId, onClose, showPrintFooter = true, title }: SheetPreviewDialogProps) {
  const navigate = useNavigate()
  const { data: exam, error, loading } = useApiData(
    examId ?
      () => {
        loadQuestions().catch(() => undefined)
        return api.exams.get(examId)
      } :
      null,
    { key: examId ?? "" }
  )
  const acceptedQuestions = exam?.questions.filter((q) => q.status === "accepted") ?? []

  return (
    <Dialog open={examId !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-w-3xl max-h-[85vh] overflow-y-auto flex flex-col">
        <DialogHeader>
          <DialogTitle>{title || exam?.title || "Pratinjau lembar"}</DialogTitle>
        </DialogHeader>
        {loading ? loadingFallback : error ? <p className="text-body-sm text-danger-700">{error}</p> : (
          acceptedQuestions.length === 0 ?
            <p className="text-body-sm text-text-tertiary py-8 text-center">Belum ada soal diterima.</p> :
            (
              <Suspense fallback={loadingFallback}>
                <SheetPreviewQuestions questions={acceptedQuestions} />
              </Suspense>
            )
        )}
        <DialogFooter className="gap-2 sm:gap-2 pt-4 border-t border-border-default mt-4">
          <Button variant="secondary" size="md" onClick={onClose}>
            Tutup
          </Button>
          {showPrintFooter && examId ?
            (
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  onClose()
                  void navigate({ to: "/preview", search: { examId } })
                }}
              >
                Buka halaman cetak
              </Button>
            ) :
            null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
