import { useNavigate } from "@tanstack/react-router"
import type { SheetTableHandlers } from "./sheet-table.types.js"

/** Adds the navigation actions shared by every sheet table to the page's own handlers. */
export function useSheetTableHandlers(handlers: SheetTableHandlers): SheetTableHandlers {
  const navigate = useNavigate()
  return {
    edit: (row) => void navigate({ to: "/review", search: { examId: row.id, mode: row.reviewMode ?? "fast" } }),
    "reuse-settings": (row) => void navigate({ to: "/generate", search: { from: row.id } }),
    correction: (row) => void navigate({ to: "/correction/$examId", params: { examId: row.id } }),
    "online-exam": (row) => void navigate({ to: "/ujian-online/$examId", params: { examId: row.id } }),
    ...handlers
  }
}
