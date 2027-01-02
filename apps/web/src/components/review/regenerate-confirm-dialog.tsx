import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@teacher-exam/ui"
import { RefreshCw } from "lucide-react"

export interface RegenerateConfirmDialogProps {
  open: boolean
  onConfirm: () => void
  onClose: () => void
  acceptedCount?: number
}

/** Confirms starting a new package from the same settings; the current draft is kept. */
export function RegenerateConfirmDialog({
  acceptedCount,
  onClose,
  onConfirm,
  open
}: RegenerateConfirmDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o: boolean) => {
        if (!o) onClose()
      }}
    >
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 shrink-0 rounded-full bg-primary-50 border border-primary-200 flex items-center justify-center">
              <RefreshCw className="text-primary-600" size={18} />
            </div>
            <div className="space-y-1">
              <AlertDialogTitle>Regenerate seluruh paket?</AlertDialogTitle>
              <AlertDialogDescription>
                Halaman Generate akan dibuka dengan pengaturan yang sama. Anda bisa mengubahnya sebelum membuat paket
                baru. Draft ini tetap tersimpan di Riwayat
                {typeof acceptedCount === "number" && acceptedCount > 0 ?
                  `, termasuk ${acceptedCount} soal yang sudah diterima/diedit.` :
                  "."}
              </AlertDialogDescription>
            </div>
          </div>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={onClose}>Batal</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            <RefreshCw className="h-4 w-4 mr-2" />
            Regenerate paket
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
