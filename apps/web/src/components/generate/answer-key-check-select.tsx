import type { AnswerKeyCheckMode } from "@teacher-exam/shared"
import { Label } from "@teacher-exam/ui"

export interface AnswerKeyCheckSelectProps {
  value: AnswerKeyCheckMode
  onChange: (value: AnswerKeyCheckMode) => void
}

/** Chooses how many generated questions get an independent answer key check. */
export function AnswerKeyCheckSelect({ onChange, value }: AnswerKeyCheckSelectProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor="answer-key-check">Cek kunci jawaban</Label>
        <select
          id="answer-key-check"
          data-testid="answer-key-check"
          aria-describedby="answer-key-check-note"
          value={value}
          onChange={(e) => onChange(e.target.value as AnswerKeyCheckMode)}
          className="h-9 rounded-xs border border-border-ui bg-bg-surface px-2 text-body-sm text-text-primary"
        >
          <option value="off">Tidak</option>
          <option value="sampled">Sebagian soal</option>
          <option value="always">Semua soal</option>
        </select>
      </div>
      <p id="answer-key-check-note" className="text-caption text-text-tertiary">
        AI memeriksa ulang kunci jawaban. Pilihan ini menambah waktu pembuatan soal.
      </p>
    </div>
  )
}
