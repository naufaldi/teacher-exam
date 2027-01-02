import { DELIVERY_ENABLED, KOREKSI_DISABLED_TITLE, KOREKSI_ENABLED } from "../../lib/feature-flags.js"
import type {
  SheetActionDef,
  SheetActionId,
  SheetColumnId,
  SheetTableRow,
  SheetTableVariant
} from "./sheet-table.types.js"

const columns = (...middle: Array<SheetColumnId>): ReadonlyArray<SheetColumnId> => [
  "lembar",
  "subject",
  "date",
  ...middle,
  "actions"
]

export const SHEET_COLUMNS: Record<SheetTableVariant, ReadonlyArray<SheetColumnId>> = {
  "dashboard-recent": columns("status"),
  history: columns("soal", "status"),
  "bank-mine": columns("soal", "visibility"),
  "bank-public": columns("soal", "author")
}

const action = (id: SheetActionId, placement: SheetActionDef["placement"], label: string): SheetActionDef => ({
  id,
  placement,
  label
})

/** Actions offered for a row, in display order. */
export function getSheetActions(
  variant: SheetTableVariant,
  row: SheetTableRow,
  readOnly = false
): ReadonlyArray<SheetActionDef> {
  const actions: Array<SheetActionDef | false> = []
  if (variant === "bank-mine" || variant === "bank-public") {
    actions.push(
      !readOnly && action("use-sheet", "primary", "Pakai lembar"),
      action("preview", "icon", "Pratinjau"),
      variant === "bank-mine" && row.isPublic !== undefined &&
        action("toggle-public", "overflow", row.isPublic ? "Jadikan privat" : "Jadikan publik")
    )
  } else {
    const history = variant === "history"
    if (row.status === "draft") {
      actions.push(action("edit", "primary", "Edit"), action("duplicate", history ? "icon" : "primary", "Duplikat"))
    } else {
      actions.push(
        history ? action("preview", "primary", "Preview") : action("preview", "icon", "Pratinjau"),
        {
          ...action("correction", history ? "icon" : "primary", "Koreksi"),
          disabled: !KOREKSI_ENABLED,
          ...(KOREKSI_ENABLED ? {} : { disabledTitle: KOREKSI_DISABLED_TITLE })
        },
        DELIVERY_ENABLED && action("online-exam", "overflow", "Ujian online"),
        history && action("share", "icon", "Bagikan"),
        action("duplicate", "overflow", "Duplikat sebagai draft")
      )
    }
    actions.push(
      history && action("reuse-settings", "overflow", "Buat lagi dengan pengaturan ini"),
      action("delete", "overflow", "Hapus lembar")
    )
  }
  return actions.filter((a): a is SheetActionDef => a !== false)
}
