import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label
} from "@teacher-exam/ui"
import { Either } from "effect"
import { useId, useState } from "react"
import type { ApiClientFailure } from "../../lib/api-errors"
import { clientErrorMessage } from "../../lib/api-errors"

export interface ConfirmDeleteDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly title: string
  readonly consequence: string
  readonly expected: string
  readonly expectedLabel: string
  readonly onConfirm: (typed: string) => Promise<Either.Either<unknown, ApiClientFailure>>
  readonly onDone: () => void
}

export function ConfirmDeleteDialog(props: ConfirmDeleteDialogProps) {
  const inputId = useId()
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const matches = typed.trim().toLowerCase() === props.expected.trim().toLowerCase()

  const close = (open: boolean) => {
    if (busy) return
    if (!open) {
      setTyped("")
      setError("")
    }
    props.onOpenChange(open)
  }

  const submit = async () => {
    setBusy(true)
    setError("")
    const result = await props.onConfirm(typed.trim())
    setBusy(false)
    if (Either.isLeft(result)) {
      setError(clientErrorMessage(result.left))
      return
    }
    setTyped("")
    props.onOpenChange(false)
    props.onDone()
  }

  return (
    <Dialog open={props.open} onOpenChange={close}>
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.consequence}</DialogDescription>
        </DialogHeader>
        <form
          className="mt-4 flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (matches && !busy) void submit()
          }}
        >
          <Label htmlFor={inputId}>
            Ketik {props.expectedLabel} <span className="font-mono break-all text-text-primary">{props.expected}</span>
          </Label>
          <Input
            id={inputId}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            className="text-base sm:text-sm"
            onChange={(event) => setTyped(event.target.value)}
          />
          {error.length > 0 ? <p role="alert" className="text-body-sm text-danger-fg">{error}</p> : null}
          <DialogFooter className="mt-4 gap-2">
            <Button type="button" variant="secondary" onClick={() => close(false)} disabled={busy}>
              Batal
            </Button>
            <Button type="submit" variant="danger" disabled={!matches || busy}>
              {busy ? "Menghapus…" : "Hapus permanen"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
