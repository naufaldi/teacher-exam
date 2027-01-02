import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@teacher-exam/ui"
import type { ReactNode } from "react"

/** Scrollable admin dialog with a title and an optional description. */
export function AdminDialog(
  { children, className, description, onClose, open, title }: {
    open: boolean
    onClose: () => void
    title: string
    description?: ReactNode
    className: string
    children: ReactNode
  }
) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        {...(description === undefined ? { "aria-describedby": undefined } : {})}
        className={`max-w-[calc(100vw-2rem)] ${className}`}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function AdminError({ error }: { error: string | null }) {
  return error ? <p role="alert" className="text-body-sm text-danger-fg">{error}</p> : null
}

/** Error line plus cancel and submit buttons for an admin form. */
export function AdminFormFooter(
  { busy, disabled, error, label, onCancel }: {
    busy: boolean
    disabled: boolean
    error: string | null
    label: string
    onCancel: () => void
  }
) {
  return (
    <>
      <AdminError error={error} />
      <DialogFooter className="gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Batal</Button>
        <Button type="submit" disabled={disabled || busy}>{busy ? "Menyimpan…" : label}</Button>
      </DialogFooter>
    </>
  )
}
