import { Button } from "@teacher-exam/ui"
import { AlertTriangle, Info } from "lucide-react"
import { useState } from "react"
import type { GeneratePrefill } from "../../lib/generate-prefill.js"

interface GeneratePrefillNoticeProps {
  prefill: GeneratePrefill
  onRestoreTopics: ((topics: ReadonlyArray<string>) => void) | undefined
}

/** Tells the teacher where the prefilled settings came from and which ones could not be reused. */
export function GeneratePrefillNotice({ onRestoreTopics, prefill }: GeneratePrefillNoticeProps) {
  const [restored, setRestored] = useState(false)
  const missing = restored ? [] : prefill.missingTopics
  const hasWarnings = prefill.warnings.length > 0 || missing.length > 0
  if (prefill.origin === undefined && !hasWarnings) return null

  return (
    <div
      role="status"
      aria-label="Pengaturan tersimpan"
      className={`flex items-start gap-2 rounded-sm border px-3 py-2 text-body-sm ${
        hasWarnings
          ? "border-warning-border bg-warning-bg text-warning-fg"
          : "border-info-border bg-info-bg text-info-fg"
      }`}
    >
      {hasWarnings ?
        <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> :
        <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
      <div className="min-w-0 space-y-1.5 break-words">
        {prefill.origin !== undefined ? <p className="font-medium">{prefill.origin}</p> : null}
        {prefill.warnings.map((warning) => <p key={warning}>{warning}</p>)}
        {missing.length > 0 ?
          (
            <>
              <p>Topik berikut tidak tersedia di daftar Bab dan tidak diisi: {missing.join(", ")}.</p>
              {onRestoreTopics !== undefined ?
                (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      onRestoreTopics(missing)
                      setRestored(true)
                    }}
                  >
                    Pakai sebagai topik kustom
                  </Button>
                ) :
                null}
            </>
          ) :
          null}
        {prefill.origin !== undefined && hasWarnings ? <p>Pengaturan lainnya sudah diisi.</p> : null}
      </div>
    </div>
  )
}
