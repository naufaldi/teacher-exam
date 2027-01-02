import { Button, DialogFooter, Input, Label } from "@teacher-exam/ui"
import { useId, useState } from "react"
import { useAction } from "../../hooks/use-action"
import type { ApiResult } from "../../hooks/use-api-data"
import { AdminDialog, AdminError } from "./admin-dialog"

export type ConfirmDeleteSpec<A> = {
  readonly title: string
  readonly consequence: string | ((target: A) => string)
  readonly expected: (target: A) => string
  readonly expectedLabel: string
  readonly onConfirm: (target: A, typed: string) => ApiResult<unknown>
}

/** Delete confirmation that asks the admin to retype `expected(target)`. */
export function ConfirmDeleteDialog<A>(
  props: ConfirmDeleteSpec<A> & { readonly target: A | null; readonly onClose: () => void; readonly onDone: () => void }
) {
  const inputId = useId()
  const [typed, setTyped] = useState("")
  const { error, pending: busy, run, setError } = useAction()
  const { consequence, target } = props
  const expected = target === null ? "" : props.expected(target)
  const matches = typed.trim().toLowerCase() === expected.trim().toLowerCase()

  const close = () => {
    if (busy) return
    setTyped("")
    setError(null)
    props.onClose()
  }

  const submit = (confirmed: A) =>
    run(() => props.onConfirm(confirmed, typed.trim()), () => {
      setTyped("")
      props.onClose()
      props.onDone()
    })

  return (
    <AdminDialog
      open={target !== null}
      onClose={close}
      title={props.title}
      description={typeof consequence === "string" ? consequence : target === null ? "" : consequence(target)}
      className="sm:max-w-lg"
    >
      <form
        className="mt-4 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (target !== null && matches && !busy) void submit(target)
        }}
      >
        <Label htmlFor={inputId}>
          Ketik {props.expectedLabel} <span className="font-mono break-all text-text-primary">{expected}</span>
        </Label>
        <Input
          id={inputId}
          value={typed}
          autoComplete="off"
          spellCheck={false}
          className="text-base sm:text-sm"
          onChange={(event) => setTyped(event.target.value)}
        />
        <AdminError error={error} />
        <DialogFooter className="mt-4 gap-2">
          <Button type="button" variant="secondary" onClick={close} disabled={busy}>
            Batal
          </Button>
          <Button type="submit" variant="danger" disabled={!matches || busy}>
            {busy ? "Menghapus…" : "Hapus permanen"}
          </Button>
        </DialogFooter>
      </form>
    </AdminDialog>
  )
}
