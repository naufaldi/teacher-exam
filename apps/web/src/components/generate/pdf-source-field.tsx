import type { PdfUploadSummary } from "@teacher-exam/shared"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileUpload
} from "@teacher-exam/ui"
import { useState } from "react"
import type { PdfLibrary } from "../../hooks/use-pdf-library.js"
import { FieldNote } from "./generate-fields.js"
import { PdfLibraryPicker } from "./pdf-library-picker.js"
import { PdfPageGapNotice } from "./pdf-page-gap.js"

const SOURCES = [["upload", "Upload baru"], ["library", "Dari perpustakaan"]] as const

/** Chooses the teacher's PDF from a new upload or the library. */
export function PdfSourceField(
  { error, onChoose, pdf }: { pdf: PdfLibrary; error: string | undefined; onChoose: () => void }
) {
  const [pendingDelete, setPendingDelete] = useState<PdfUploadSummary | null>(null)
  const cancelDelete = () => setPendingDelete(null)

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {SOURCES.map(([source, label]) => (
          <Button
            key={source}
            type="button"
            variant={pdf.source === source ? "primary" : "secondary"}
            size="sm"
            onClick={() => pdf.setSource(source)}
          >
            {label}
          </Button>
        ))}
      </div>
      {pdf.source === "upload" ?
        (
          <FileUpload
            onFileSelect={(file) => {
              pdf.chooseFile(file)
              onChoose()
            }}
            onFileRemove={() => pdf.chooseFile(null)}
            selectedFile={pdf.file}
          />
        ) :
        (
          <PdfLibraryPicker
            items={pdf.library.items}
            loading={pdf.library.loading}
            selectedId={pdf.item?.id ?? null}
            onSelect={(item) => {
              pdf.chooseItem(item)
              onChoose()
            }}
            onDelete={setPendingDelete}
          />
        )}
      {pdf.pageGap !== undefined ? <PdfPageGapNotice gap={pdf.pageGap} /> : null}
      {pdf.chosen ?
        (
          <label className="flex items-start gap-2 text-body-sm text-text-tertiary">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-border-ui"
              checked={false}
              disabled
              aria-label="Sertakan gambar dari PDF (segera hadir)"
            />
            <span>
              Sertakan gambar dari PDF <span className="text-caption">(segera hadir)</span>
            </span>
          </label>
        ) :
        null}
      {error !== undefined ? <FieldNote alert tone="text-danger-fg">{error}</FieldNote> : null}
      <Dialog open={pendingDelete !== null} onOpenChange={(open) => !open && cancelDelete()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus PDF dari perpustakaan?</DialogTitle>
            <DialogDescription>
              {pendingDelete?.filename} akan dihapus dari perpustakaan Anda. Tindakan ini tidak dapat dibatalkan.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={cancelDelete}>Batal</Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                if (pendingDelete === null) return
                cancelDelete()
                void pdf.remove(pendingDelete.id)
              }}
            >
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
