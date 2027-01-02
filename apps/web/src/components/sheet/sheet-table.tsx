import { examTypeLabel, resolveExamSubjectLabel } from "@teacher-exam/shared"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "@teacher-exam/ui"
import { CheckSquare, Copy, Eye, Globe, Link2, Lock, MonitorPlay, MoreHorizontal, Pencil, Trash2 } from "lucide-react"
import { type ReactNode, useState } from "react"
import { subjectMetaFor } from "../../lib/subjects.js"
import { RenameExam } from "../shared/rename-exam.js"
import { getSheetActions, SHEET_COLUMNS } from "./sheet-table.actions.js"
import type {
  SheetActionDef,
  SheetActionId,
  SheetColumnId,
  SheetTableProps,
  SheetTableRow
} from "./sheet-table.types.js"

const WIDE = "hidden lg:table-cell"
const MUTED = "text-body-sm text-text-secondary"
const TIP = "max-w-[420px] whitespace-normal"

const COLUMNS: Record<SheetColumnId, { label: string; head: string; cell?: string }> = {
  lembar: { label: "Lembar", head: "w-[32%]" },
  subject: { label: "Mata Pelajaran", head: "w-[14%]", cell: `${MUTED} truncate` },
  date: { label: "Tanggal", head: "w-[11%]", cell: `${MUTED} tabular-nums` },
  soal: { label: "Soal", head: "w-[7%] tabular-nums", cell: `${MUTED} tabular-nums` },
  status: { label: "Status", head: `w-[12%] ${WIDE} text-center`, cell: `${WIDE} text-center` },
  visibility: { label: "Visibilitas", head: `w-[12%] ${WIDE} text-center`, cell: `${WIDE} text-center` },
  author: { label: "Penulis", head: `w-[12%] ${WIDE}`, cell: `${WIDE} ${MUTED} truncate` },
  actions: { label: "Aksi", head: "w-[24%] text-right" }
}

const ICONS: Record<SheetActionId, ReactNode> = {
  preview: <Eye size={13} />,
  edit: <Pencil size={13} />,
  duplicate: <Copy size={14} />,
  "reuse-settings": <Copy size={14} />,
  "use-sheet": <Copy size={14} />,
  correction: <CheckSquare size={14} />,
  "online-exam": <MonitorPlay size={14} />,
  share: <Link2 size={14} />,
  delete: <Trash2 size={13} />,
  "toggle-public": <Globe size={13} />
}

function StatusBadge({ children, variant }: { variant: "success" | "warning" | "secondary"; children: ReactNode }) {
  return (
    <div className="flex items-center justify-center">
      <Badge variant={variant} className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-current inline-block shrink-0" />
        {children}
      </Badge>
    </div>
  )
}

function SheetTableRowView(
  { handlers, onRenamed, readOnly, row, useSheetLoadingId, variant }: Omit<SheetTableProps, "rows"> & {
    row: SheetTableRow
  }
) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const subjMeta = row.subject ? subjectMetaFor(row.subject) : null
  const subjLabel = resolveExamSubjectLabel({ subject: row.subject, subjectLabel: row.subjectLabel })
  const subjShort = subjMeta?.short ?? (subjLabel.length > 4 ? `${subjLabel.slice(0, 4)}…` : subjLabel)
  const actions = getSheetActions(variant, row, readOnly)
  const isFinal = row.status === "final"
  const topics = row.topics.join(", ")
  const subtitle = variant === "dashboard-recent" ? topics : `${examTypeLabel(row.examType)} · ${topics}`

  const runAction = (id: SheetActionId) => id === "delete" ? setConfirmOpen(true) : handlers[id]?.(row)
  const placed = (placement: SheetActionDef["placement"]) => actions.filter((a) => a.placement === placement)
  const overflowActions = placed("overflow")

  function renderPrimary({ disabled, disabledTitle, id, label }: SheetActionDef) {
    const onClick = () => runAction(id)
    if (id === "use-sheet") {
      const loading = useSheetLoadingId === row.id
      return (
        <Button key={id} variant="primary" size="sm" disabled={loading} onClick={onClick} className="shrink-0">
          <Copy size={14} className="mr-1.5" aria-hidden />
          {loading ? "Memuat…" : label}
        </Button>
      )
    }
    return (
      <Button
        key={id}
        variant="secondary"
        size="sm"
        onClick={onClick}
        disabled={disabled}
        title={disabled ? disabledTitle : undefined}
        className="shrink-0"
      >
        {ICONS[id]}
        <span className="ml-1.5">{label}</span>
      </Button>
    )
  }

  const cells: Record<SheetColumnId, () => ReactNode> = {
    lembar: () => (
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-8 h-10 border border-kertas-300 rounded-xs bg-bg-surface flex items-center justify-center font-bold text-body-sm shrink-0 ${
            subjMeta?.dotClass ?? "text-text-secondary"
          }`}
          style={{ fontFamily: "var(--font-serif)" }}
        >
          {subjShort}
        </div>
        <div className="min-w-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => runAction(isFinal ? "preview" : "edit")}
                className="block w-full text-left font-semibold text-body-sm text-text-primary leading-snug truncate hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 rounded-xs"
              >
                {row.title}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" align="start" className={TIP}>{row.title}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="text-caption text-text-tertiary mt-0.5 truncate cursor-default">{subtitle}</div>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" className={TIP}>{subtitle}</TooltipContent>
          </Tooltip>
        </div>
        {onRenamed ?
          <RenameExam compact examId={row.id} title={row.title} onRenamed={(title) => onRenamed(row.id, title)} /> :
          null}
      </div>
    ),
    subject: () => `${subjLabel} · K${row.grade}`,
    date: () => new Date(row.date).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }),
    soal: () => row.questionCount ?? "—",
    status: () => <StatusBadge variant={isFinal ? "success" : "warning"}>{isFinal ? "Final" : "Draft"}</StatusBadge>,
    visibility: () =>
      row.isPublic ?
        (
          <StatusBadge variant="success">
            <Globe size={12} aria-hidden />
            Publik
          </StatusBadge>
        ) :
        (
          <StatusBadge variant="secondary">
            <Lock size={12} aria-hidden />
            Privat
          </StatusBadge>
        ),
    author: () => row.authorName ?? "—",
    actions: () => (
      <div className="flex items-center justify-end gap-1.5 whitespace-nowrap min-w-0">
        {placed("primary").map((action) => renderPrimary(action))}
        {placed("icon").map(({ disabled, disabledTitle, id, label }) => (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => runAction(id)}
                disabled={disabled || undefined}
                aria-label={label}
                className="w-8 px-0 shrink-0"
              >
                {ICONS[id]}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{disabled && disabledTitle ? disabledTitle : label}</TooltipContent>
          </Tooltip>
        ))}
        {overflowActions.length > 0 ?
          (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Aksi lain"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-sm text-text-tertiary hover:bg-kertas-100 hover:text-text-primary cursor-pointer transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
                >
                  <MoreHorizontal size={14} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" sideOffset={6} className="w-auto min-w-[180px] p-1">
                {overflowActions.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(id)}
                    className={`w-full text-left px-3 py-2 text-body-sm rounded-xs inline-flex items-center gap-2 cursor-pointer ${
                      id === "delete" ? "text-danger-fg hover:bg-danger-bg" : "text-text-primary hover:bg-kertas-50"
                    }`}
                  >
                    {ICONS[id]}
                    {label}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          ) :
          null}
      </div>
    )
  }

  return (
    <>
      <TableRow>
        {SHEET_COLUMNS[variant].map((column) => (
          <TableCell key={column} className={`px-5 py-3.5 align-middle ${COLUMNS[column].cell ?? ""}`}>
            {cells[column]()}
          </TableCell>
        ))}
      </TableRow>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus lembar ini?</DialogTitle>
            <DialogDescription>
              Tindakan ini tidak dapat dibatalkan. Lembar ujian akan dihapus secara permanen.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" size="md" onClick={() => setConfirmOpen(false)}>
              Batal
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => {
                setConfirmOpen(false)
                handlers.delete?.(row)
              }}
            >
              Ya, Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function SheetTable({ rows, ...props }: SheetTableProps) {
  return (
    <TooltipProvider delayDuration={250}>
      <div className="bg-bg-surface border border-border-default rounded-md overflow-hidden [&>div]:overflow-x-auto">
        <Table className="table-fixed min-w-[880px]">
          <TableHeader className="bg-kertas-50">
            <TableRow className="border-b border-border-default hover:bg-kertas-50">
              {SHEET_COLUMNS[props.variant].map((column) => (
                <TableHead
                  key={column}
                  className={`text-caption font-semibold tracking-wider uppercase text-text-tertiary px-5 py-3 h-auto ${
                    COLUMNS[column].head
                  }`}
                >
                  {COLUMNS[column].label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => <SheetTableRowView key={row.id} row={row} {...props} />)}
          </TableBody>
        </Table>
      </div>
    </TooltipProvider>
  )
}
