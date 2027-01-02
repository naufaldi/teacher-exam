import type { ExportFormat, ExportVariant } from "@teacher-exam/shared"
import { recordFunnelStage } from "@teacher-exam/shared/funnel"
import { Button, Popover, PopoverContent, PopoverTrigger } from "@teacher-exam/ui"
import { ChevronDown, FileText, FileType, Printer } from "lucide-react"
import { useId, useState } from "react"
import { createPortal } from "react-dom"
import { exportFailureMessage } from "../lib/export-failure"
import { activeFunnelSink } from "../lib/sentry-client"
import type { ExamSheetTab } from "./exam-sheet/exam-sheet-controls.js"
import { ExamTableSection, type ExamTableSheet } from "./exam-sheet/exam-table-section.js"
import { type PrintScope, triggerPrint } from "./exam-sheet/print-scope.js"

type ExportPart = {
  variant: ExportVariant
  label: string
  actionLabel: string
  scope: PrintScope
  hasKey: boolean
}

const PARTS: readonly [ExportPart, ...Array<ExportPart>] = [
  { variant: "soal", label: "Soal", actionLabel: "Soal", scope: "soal", hasKey: false },
  { variant: "lembar_jawaban", label: "Lembar Jawaban", actionLabel: "Lembar Jawaban", scope: "lj", hasKey: false },
  {
    variant: "soal_lembar_jawaban",
    label: "Soal + Lembar Jawaban",
    actionLabel: "Soal + Lembar Jawaban",
    scope: "siswa",
    hasKey: false
  },
  { variant: "kunci", label: "Kunci", actionLabel: "Kunci Jawaban", scope: "kunci", hasKey: true },
  {
    variant: "pembahasan",
    label: "Pembahasan",
    actionLabel: "Pembahasan (berisi kunci)",
    scope: "pembahasan",
    hasKey: true
  },
  { variant: "kisi_kisi", label: "Kisi-kisi", actionLabel: "Kisi-kisi", scope: "kisi", hasKey: false },
  {
    variant: "kartu_soal",
    label: "Kartu soal",
    actionLabel: "Kartu soal (berisi kunci)",
    scope: "kartu",
    hasKey: true
  }
]

const TAB_PARTS: Record<ExamSheetTab, ExportVariant> = {
  semua: "soal",
  soal: "soal",
  lj: "lembar_jawaban",
  kunci: "kunci",
  pembahasan: "pembahasan"
}

const ACTION_CLASS = "h-auto min-h-9 w-full justify-start py-1.5 text-left"

type ExportSectionMenuProps = {
  /** Tab shown on screen; its part is preselected whenever the menu opens. */
  activeTab: ExamSheetTab
  hasPembahasan: boolean
  /** Downloads the chosen part. A rejection is shown to the teacher. */
  onExport: (format: ExportFormat, variant: ExportVariant) => Promise<void>
  /** Content used to print kisi-kisi and kartu soal, which have no tab on screen. */
  sheet: ExamTableSheet
}

/** Single menu to download or print one part of an exam sheet. */
export function ExportSectionMenu({ activeTab, hasPembahasan, onExport, sheet }: ExportSectionMenuProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [variant, setVariant] = useState<ExportVariant>(TAB_PARTS[activeTab])
  const [printedTable, setPrintedTable] = useState<"kisi" | "kartu" | null>(null)

  const isUnavailable = (part: ExportVariant) => part === "pembahasan" && !hasPembahasan
  const selected = PARTS.find((part) => part.variant === variant) ?? PARTS[0]
  const unavailable = isUnavailable(variant)

  const handleOpenChange = (next: boolean) => {
    if (next) setVariant(TAB_PARTS[activeTab])
    setOpen(next)
  }

  const runExport = async (format: ExportFormat) => {
    setOpen(false)
    setBusy(true)
    setErrorMessage(null)
    recordFunnelStage("print", activeFunnelSink())
    try {
      await onExport(format, variant)
    } catch (err) {
      setErrorMessage(exportFailureMessage(`${format.toUpperCase()} ${selected.label}`, err))
    } finally {
      setBusy(false)
    }
  }

  const handlePrint = () => {
    setOpen(false)
    setErrorMessage(null)
    recordFunnelStage("print", activeFunnelSink())
    if (selected.scope === "kisi" || selected.scope === "kartu") setPrintedTable(selected.scope)
    triggerPrint(selected.scope)
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <Button variant="primary" size="sm" disabled={busy} aria-busy={busy} type="button">
            {busy ? "Mengekspor..." : "Unduh / Cetak"}
            <ChevronDown className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={12}
          aria-label="Unduh atau cetak lembar"
          data-no-print
          className="w-80 max-w-[calc(100vw-24px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-3 space-y-3 sm:w-[34rem] sm:grid sm:grid-cols-[13rem_1fr] sm:items-start sm:gap-3 sm:space-y-0"
        >
          <fieldset className="space-y-0.5">
            <legend className="px-2 pb-1 text-caption font-semibold text-text-secondary">Bagian lembar</legend>
            {PARTS.map((part) => {
              const disabled = isUnavailable(part.variant)
              return (
                <div key={part.variant}>
                  <label
                    className={`flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm ${
                      disabled ? "cursor-not-allowed text-text-tertiary" : "cursor-pointer hover:bg-kertas-100"
                    } ${part.variant === variant ? "bg-kertas-100 font-semibold" : ""}`}
                  >
                    <input
                      type="radio"
                      name={id}
                      className="size-4 shrink-0 accent-primary-600"
                      checked={part.variant === variant}
                      disabled={disabled}
                      aria-describedby={disabled ? `${id}-hint` : undefined}
                      onChange={() => setVariant(part.variant)}
                    />
                    {part.label}
                  </label>
                  {disabled ?
                    (
                      <p id={`${id}-hint`} className="pl-8 pr-2 pb-1 text-caption text-text-secondary">
                        Pembahasan belum tersedia untuk ujian ini. Buat pembahasan terlebih dahulu.
                      </p>
                    ) :
                    null}
                </div>
              )
            })}
          </fieldset>

          <div className="flex flex-col gap-1.5 border-t border-border-default pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-3">
            <p className="pb-1 text-caption font-semibold text-text-secondary">Format</p>
            {selected.hasKey && !unavailable ?
              (
                <p className="rounded-sm border border-warning-border bg-warning-bg px-2 py-1.5 text-caption text-warning-fg">
                  Berisi kunci jawaban. Jangan dibagikan ke siswa.
                </p>
              ) :
              null}

            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={ACTION_CLASS}
              disabled={unavailable}
              onClick={() => void runExport("pdf")}
            >
              <FileText className="h-4 w-4 shrink-0" />
              {`Unduh PDF ${selected.actionLabel}`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={ACTION_CLASS}
              disabled={unavailable}
              onClick={() => void runExport("docx")}
            >
              <FileType className="h-4 w-4 shrink-0" />
              {`Unduh DOCX ${selected.actionLabel}`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={ACTION_CLASS}
              disabled={unavailable}
              onClick={handlePrint}
            >
              <Printer className="h-4 w-4 shrink-0" />
              {`Cetak ${selected.actionLabel}`}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {errorMessage !== null ?
        <p role="alert" className="max-w-[32ch] text-caption text-danger-600">{errorMessage}</p> :
        null}
      {printedTable !== null ?
        createPortal(
          <ExamTableSection kind={printedTable} {...sheet} />,
          document.querySelector("[data-print-content]") ?? document.body
        ) :
        null}
    </div>
  )
}
