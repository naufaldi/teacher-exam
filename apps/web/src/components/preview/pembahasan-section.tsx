import type { ExamDetailResponse } from "@teacher-exam/shared"
import { DISCUSSION_MAX_CHARS } from "@teacher-exam/shared"
import { Button, Textarea } from "@teacher-exam/ui"
import { Either } from "effect"
import { BookOpen, Pencil, RefreshCw } from "lucide-react"
import { useState } from "react"
import { clientErrorMessage } from "../../lib/api-errors.js"
import { api } from "../../lib/api.js"
import { PaperFrame } from "../exam-sheet/exam-sheet-sections.js"
import { MarkdownMath } from "../markdown-math.js"
import { ConfirmDialog } from "./confirm-dialog.js"

function failureMessage(message: string): string {
  return message.toLowerCase().includes("failed to fetch")
    ? "Koneksi terputus saat membuat pembahasan. Coba lagi sebentar."
    : message || "Gagal membuat pembahasan. Coba lagi."
}

/** Pembahasan on the owner's Preview: live generation, regeneration, hand editing and a stale warning. */
export function PembahasanSection({ exam, onSaved }: { exam: ExamDetailResponse; onSaved?: () => void }) {
  const [md, setMd] = useState<string | null>(exam.discussionMd)
  const [stale, setStale] = useState(exam.discussionStale === true)
  const [streamed, setStreamed] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const generating = streamed !== null
  const shown = streamed || md

  const accept = (updated: ExamDetailResponse) => {
    setMd(updated.discussionMd)
    setStale(updated.discussionStale === true)
    onSaved?.()
  }

  const generate = () => {
    setStreamed("")
    setError(null)
    void api.exams.streamDiscussion(
      exam.id,
      (updated) => {
        accept(updated)
        setStreamed(null)
      },
      (message) => {
        setError(failureMessage(message))
        setStreamed(null)
      },
      { replace: md !== null, onChunk: (text) => setStreamed((current) => (current ?? "") + text) }
    )
  }

  const save = async (text: string) => {
    setSaving(true)
    setError(null)
    const result = await api.exams.saveDiscussion(exam.id, text)
    setSaving(false)
    if (Either.isLeft(result)) {
      setError(`Gagal menyimpan pembahasan. ${clientErrorMessage(result.left)}`)
      return
    }
    accept(result.right)
    setDraft(null)
  }

  const errorText = error ? <p role="alert" className="text-sm text-danger-600">{error}</p> : null

  return (
    <div data-print-section="pembahasan" className="print-break-before">
      {md !== null && exam.userId ?
        (
          <div data-no-print className="mb-3 space-y-2">
            {stale ?
              (
                <p
                  role="status"
                  className="rounded-md border border-warning-border bg-warning-bg px-4 py-3 text-body-sm text-warning-fg"
                >
                  Soal sudah berubah sejak pembahasan ini dibuat. Buat ulang atau edit pembahasan agar sesuai lagi.
                </p>
              ) :
              null}
            {draft === null ?
              (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={generating}
                    onClick={() => {
                      setError(null)
                      setDraft(md)
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5 mr-1.5" /> Edit pembahasan
                  </Button>
                  <Button variant="secondary" size="sm" disabled={generating} onClick={() => setConfirming(true)}>
                    <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> {generating ? "Membuat Pembahasan..." : "Buat ulang"}
                  </Button>
                </div>
              ) :
              (
                <div className="space-y-2">
                  <Textarea
                    aria-label="Teks pembahasan"
                    className="min-h-80 font-mono text-sm"
                    maxLength={DISCUSSION_MAX_CHARS}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={saving}
                      onClick={() => {
                        setError(null)
                        setDraft(null)
                      }}
                    >
                      Batal
                    </Button>
                    <Button size="sm" disabled={saving || draft.trim() === ""} onClick={() => void save(draft)}>
                      {saving ? "Menyimpan..." : "Simpan"}
                    </Button>
                  </div>
                </div>
              )}
            {errorText}
          </div>
        ) :
        null}
      <PaperFrame>
        <div className="text-center border-b-2 border-black pb-3 mb-5">
          <p className="text-base font-bold uppercase">PEMBAHASAN</p>
        </div>
        {shown ?
          (
            <div className="prose prose-sm max-w-none text-[13px] leading-relaxed" aria-busy={generating}>
              <MarkdownMath markdown={draft ?? shown} />
            </div>
          ) :
          null}
        {md === null ?
          (
            <div data-no-print className="flex flex-col items-center gap-4 py-8 text-center">
              {shown ? null : <p className="text-sm text-kertas-600">Pembahasan belum dibuat untuk ujian ini.</p>}
              {errorText}
              <Button onClick={generate} disabled={generating}>
                <BookOpen className="h-4 w-4 mr-2" />
                {generating ? "Membuat Pembahasan..." : error ? "Coba Lagi" : "Generate Pembahasan"}
              </Button>
            </div>
          ) :
          null}
      </PaperFrame>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Buat ulang pembahasan?"
        description="AI akan menulis pembahasan baru untuk menggantikan pembahasan saat ini, termasuk perubahan yang Anda buat sendiri."
        confirmLabel="Ganti pembahasan"
        onConfirm={generate}
      />
    </div>
  )
}
