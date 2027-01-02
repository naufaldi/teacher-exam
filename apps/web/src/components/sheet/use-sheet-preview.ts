import { useState } from "react"
import type { SheetTableRow } from "./sheet-table.types.js"

export function useSheetPreview() {
  const [row, setRow] = useState<SheetTableRow | null>(null)
  return {
    openPreview: (next: SheetTableRow) => setRow(next),
    dialogProps: { examId: row?.id ?? null, title: row?.title, onClose: () => setRow(null) }
  }
}
