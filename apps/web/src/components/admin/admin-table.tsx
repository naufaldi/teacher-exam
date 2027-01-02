import { Button, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@teacher-exam/ui"
import { type ReactNode, useState } from "react"
import { useToastAction } from "../../hooks/use-action"
import type { ApiResult } from "../../hooks/use-api-data"
import { AdminFormDialog, type AdminFormSpec } from "./admin-form-dialog"
import { ConfirmDeleteDialog, type ConfirmDeleteSpec } from "./confirm-delete-dialog"
import { type AdminPageResult, LoadMore, renderLoad, useAdminPages } from "./use-admin-data"

export type Column<A> = {
  readonly head: string
  readonly cell: (row: A) => ReactNode
  readonly className?: string
  readonly numeric?: boolean
}

export type PanelControls<A> = {
  readonly reload: () => void
  readonly rows: ReadonlyArray<A>
  readonly edit: (row: A) => void
  readonly act: (task: () => ApiResult<unknown>, success: string) => void
}

export function RowActionButton(
  { ariaLabel, children, danger = false, onClick }: {
    readonly ariaLabel?: string | undefined
    readonly children: ReactNode
    readonly danger?: boolean
    readonly onClick: () => void
  }
) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className={danger ? "text-danger-fg" : undefined}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

/** Admin table driven by column definitions, with an optional trailing actions column. */
export function AdminTable<A extends { readonly id: string }>(
  { actions, columns, empty, rows }: {
    rows: ReadonlyArray<A>
    columns: ReadonlyArray<Column<A>>
    empty: string
    actions?: ((row: A) => ReactNode) | undefined
  }
) {
  if (rows.length === 0) return <p className="py-8 text-body-sm text-text-tertiary">{empty}</p>
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Table className="min-w-[760px]">
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column.head} className={column.numeric ? "text-right" : undefined}>
                {column.head}
              </TableHead>
            ))}
            {actions ?
              (
                <TableHead>
                  <span className="sr-only">Aksi</span>
                </TableHead>
              ) :
              null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              {columns.map((column) => (
                <TableCell
                  key={column.head}
                  className={column.numeric ? "text-right tabular-nums" : column.className}
                >
                  {column.cell(row)}
                </TableCell>
              ))}
              {actions ?
                (
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">{actions(row)}</div>
                  </TableCell>
                ) :
                null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function SearchBox({ onSearch, placeholder }: { onSearch: (q: string) => void; placeholder: string }) {
  const [value, setValue] = useState("")
  return (
    <form
      role="search"
      className="mb-4 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        onSearch(value)
      }}
    >
      <Input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        className="max-w-sm text-base sm:text-sm"
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" variant="secondary">Cari</Button>
    </form>
  )
}

type PanelProps<A, N extends string> = {
  readonly load: (q: string, offset: number) => ApiResult<AdminPageResult<A>>
  readonly search?: string
  readonly empty: string
  readonly columns: ReadonlyArray<Column<A>>
  readonly noun?: (row: A) => string
  readonly canManage?: (row: A) => boolean
  readonly before?: (row: A, panel: PanelControls<A>) => ReactNode
  readonly after?: (row: A, panel: PanelControls<A>) => ReactNode
  readonly edit?: AdminFormSpec<A, N> & { readonly custom?: boolean }
  readonly remove?: ConfirmDeleteSpec<A>
  readonly children?: (panel: PanelControls<A>) => ReactNode
}

/**
 * Searchable, paged admin list. `edit` and `remove` add "Ubah" and "Hapus" row actions named after `noun`;
 * `before` and `after` add custom actions around "Ubah".
 */
export function AdminPanel<A extends { readonly id: string }, N extends string = string>(props: PanelProps<A, N>) {
  const { after, before, edit, remove } = props
  const [q, setQ] = useState("")
  const [editing, setEditing] = useState<A | null>(null)
  const [removing, setRemoving] = useState<A | null>(null)
  const pages = useAdminPages((offset) => props.load(q, offset), q)
  const { reload } = pages
  const { run } = useToastAction()

  const panel: PanelControls<A> = {
    reload,
    rows: pages.state.data ?? [],
    edit: setEditing,
    act: (task, success) => void run(task, { success, onSuccess: reload })
  }
  const label = (verb: string, row: A) => `${verb} ${props.noun?.(row) ?? ""}`.trim()
  const hasActions = before !== undefined || edit !== undefined || remove !== undefined

  const actions = (row: A) =>
    props.canManage?.(row) === false ? null : (
      <>
        {before?.(row, panel)}
        {edit && !edit.custom ?
          <RowActionButton ariaLabel={label("Ubah", row)} onClick={() => setEditing(row)}>Ubah</RowActionButton> :
          null}
        {after?.(row, panel)}
        {remove ?
          (
            <RowActionButton danger ariaLabel={label("Hapus", row)} onClick={() => setRemoving(row)}>
              Hapus
            </RowActionButton>
          ) :
          null}
      </>
    )

  return (
    <>
      {props.search === undefined ? null : <SearchBox onSearch={setQ} placeholder={props.search} />}
      {renderLoad(pages.state, (rows) => (
        <AdminTable
          rows={rows}
          columns={props.columns}
          empty={props.empty}
          actions={hasActions ? actions : undefined}
        />
      ))}
      <LoadMore {...pages} />
      {props.children?.(panel)}
      {edit ?
        <AdminFormDialog {...edit} target={editing} onClose={() => setEditing(null)} onDone={reload} /> :
        null}
      {remove ?
        <ConfirmDeleteDialog {...remove} target={removing} onClose={() => setRemoving(null)} onDone={reload} /> :
        null}
    </>
  )
}
