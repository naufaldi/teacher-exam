import { useNavigate } from "@tanstack/react-router"
import { Button } from "@teacher-exam/ui"
import { Either } from "effect"
import { Pencil } from "lucide-react"
import { useState } from "react"
import { api } from "../../lib/api.js"
import { ConfirmDialog } from "./confirm-dialog.js"

/** Opens an editable copy of a finalized sheet, leaving the original and anything tied to it untouched. */
export function EditExamButton({ examId }: { examId: string }) {
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  const openCopy = async () => {
    setPending(true)
    setFailed(false)
    const result = await api.exams.duplicate(examId)
    if (Either.isLeft(result)) {
      setPending(false)
      setFailed(true)
      return
    }
    await navigate({ to: "/review", search: { examId: result.right.id, mode: result.right.reviewMode } })
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="secondary" size="sm" disabled={pending} onClick={() => setConfirming(true)}>
        <Pencil className="h-3.5 w-3.5 mr-1.5" /> {pending ? "Menyiapkan..." : "Edit lembar"}
      </Button>
      {failed ? <p role="alert" className="text-caption text-danger-600">Gagal membuka salinan. Coba lagi.</p> : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Edit salinan lembar ini?"
        description="Perubahan dibuat di salinan baru yang berstatus draft. Lembar asli, tautan berbagi, dan hasil ujiannya tetap sama. Salinan masuk ke Bank Soal sebagai lembar baru setelah difinalisasi."
        confirmLabel="Edit salinan"
        onConfirm={() => void openCopy()}
      />
    </div>
  )
}
