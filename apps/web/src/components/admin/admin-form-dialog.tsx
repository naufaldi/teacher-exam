import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea
} from "@teacher-exam/ui"
import { Either } from "effect"
import { useId, useState } from "react"
import type { ApiClientFailure } from "../../lib/api-errors"
import { clientErrorMessage } from "../../lib/api-errors"

export interface AdminFormField {
  readonly name: string
  readonly label: string
  readonly kind?: "text" | "textarea" | "number" | "datetime-local"
  readonly required?: boolean
  readonly hint?: string
}

export type AdminFormValues = Record<string, string>

export interface AdminFormDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly title: string
  readonly description?: string
  readonly fields: ReadonlyArray<AdminFormField>
  readonly initial: AdminFormValues
  readonly submitLabel?: string
  readonly onSubmit: (values: AdminFormValues) => Promise<Either.Either<unknown, ApiClientFailure>>
  readonly onDone: () => void
}

export function AdminFormDialog(props: AdminFormDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description === undefined ? null : <DialogDescription>{props.description}</DialogDescription>}
        </DialogHeader>
        {props.open ? <AdminForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function AdminForm(props: AdminFormDialogProps) {
  const baseId = useId()
  const [values, setValues] = useState<AdminFormValues>(props.initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const missing = props.fields.some((field) => field.required === true && (values[field.name] ?? "").trim() === "")

  const submit = async () => {
    setBusy(true)
    setError("")
    const result = await props.onSubmit(values)
    setBusy(false)
    if (Either.isLeft(result)) {
      setError(clientErrorMessage(result.left))
      return
    }
    props.onOpenChange(false)
    props.onDone()
  }

  return (
    <form
      className="mt-2 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!missing && !busy) void submit()
      }}
    >
      {props.fields.map((field) => {
        const id = `${baseId}-${field.name}`
        const value = values[field.name] ?? ""
        const onChange = (next: string) => setValues((prev) => ({ ...prev, [field.name]: next }))
        return (
          <div key={field.name} className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{field.label}</Label>
            {field.kind === "textarea" ?
              (
                <Textarea
                  id={id}
                  value={value}
                  rows={3}
                  className="text-base sm:text-sm"
                  onChange={(event) => onChange(event.target.value)}
                />
              ) :
              (
                <Input
                  id={id}
                  type={field.kind ?? "text"}
                  value={value}
                  inputMode={field.kind === "number" ? "numeric" : undefined}
                  className="text-base sm:text-sm"
                  onChange={(event) => onChange(event.target.value)}
                />
              )}
            {field.hint === undefined ? null : <p className="text-body-sm text-text-tertiary">{field.hint}</p>}
          </div>
        )
      })}
      {error.length > 0 ? <p role="alert" className="text-body-sm text-danger-fg">{error}</p> : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => props.onOpenChange(false)}>
          Batal
        </Button>
        <Button type="submit" disabled={missing || busy}>{busy ? "Menyimpan…" : props.submitLabel ?? "Simpan"}</Button>
      </DialogFooter>
    </form>
  )
}

export const textOrNull = (value: string | undefined): string | null => {
  const trimmed = (value ?? "").trim()
  return trimmed.length === 0 ? null : trimmed
}
