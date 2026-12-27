import { Button } from "@teacher-exam/ui"
import { useState } from "react"
import { exportFailureMessage } from "../lib/export-failure"

type ExportActionButtonProps = {
  label: string
  onExport: () => Promise<void>
  variant?: "secondary" | "ghost"
}

export function ExportActionButton({ label, onExport, variant = "secondary" }: ExportActionButtonProps) {
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const runExport = async () => {
    setBusy(true)
    setErrorMessage(null)
    try {
      await onExport()
    } catch (err) {
      setErrorMessage(exportFailureMessage(label, err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Button
        variant={variant}
        size="sm"
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void runExport()}
      >
        {label}
      </Button>
      {errorMessage !== null ?
        <p role="alert" className="max-w-[32ch] text-caption text-danger-600">{errorMessage}</p> :
        null}
    </div>
  )
}
