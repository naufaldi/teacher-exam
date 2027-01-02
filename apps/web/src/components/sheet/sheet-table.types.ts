import type { Exam } from "@teacher-exam/shared"

export type SheetTableVariant = "dashboard-recent" | "history" | "bank-mine" | "bank-public"

export type SheetTableRow =
  & Pick<Exam, "title" | "subject" | "subjectLabel" | "grade" | "topics" | "examType" | "status">
  & {
    id: string
    date: string
    questionCount: number | null
    isPublic?: boolean
    authorName?: string
    reviewMode?: Exam["reviewMode"]
  }

export type SheetColumnId = "lembar" | "subject" | "date" | "soal" | "status" | "visibility" | "author" | "actions"

export type SheetActionId =
  | "edit"
  | "preview"
  | "duplicate"
  | "reuse-settings"
  | "correction"
  | "online-exam"
  | "share"
  | "use-sheet"
  | "toggle-public"
  | "delete"

export type SheetActionDef = {
  id: SheetActionId
  placement: "primary" | "icon" | "overflow"
  label: string
  disabled?: boolean
  disabledTitle?: string
}

export type SheetTableHandlers = Partial<Record<SheetActionId, (row: SheetTableRow) => void>>

export interface SheetTableProps {
  variant: SheetTableVariant
  rows: ReadonlyArray<SheetTableRow>
  readOnly?: boolean
  useSheetLoadingId?: string | null
  onRenamed?: (id: string, title: string) => void
  handlers: SheetTableHandlers
}
