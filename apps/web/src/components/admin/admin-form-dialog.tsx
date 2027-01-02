import { Input, Label, Textarea } from "@teacher-exam/ui"
import { useId, useRef, useState } from "react"
import { useAction } from "../../hooks/use-action"
import type { ApiResult } from "../../hooks/use-api-data"
import { AdminDialog, AdminFormFooter } from "./admin-dialog"

export interface AdminFormField<N extends string = string> {
  readonly name: N
  readonly label: string
  readonly kind?: "text" | "textarea" | "number" | "datetime-local"
  readonly required?: boolean
  readonly hint?: string
}

export type AdminFormSpec<A, N extends string> = {
  readonly title: string | ((target: A) => string)
  readonly description?: string | ((target: A) => string)
  readonly fields: ReadonlyArray<AdminFormField<N>>
  readonly initial?: (target: A) => Record<N, string>
  readonly submitLabel?: string
  readonly onSubmit: (target: A, values: Record<N, string>) => ApiResult<unknown>
}

type FormProps<A, N extends string> = AdminFormSpec<A, N> & {
  readonly target: A | null
  readonly onClose: () => void
  readonly onDone: () => void
}

function resolve<A>(text: string | ((target: A) => string), target: A): string {
  return typeof text === "string" ? text : text(target)
}

/** Edit form for `target`; without `initial`, fields start from the target's properties of the same name. */
export function AdminFormDialog<A extends object, N extends string>(props: FormProps<A, N>) {
  const { description, onClose, target, title } = props
  const shown = useRef(target)
  if (target !== null) shown.current = target
  const row = shown.current
  return (
    <AdminDialog
      open={target !== null}
      onClose={onClose}
      title={row === null ? "" : resolve(title, row)}
      description={description === undefined || row === null ? undefined : resolve(description, row)}
      className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
    >
      {target === null ? null : <AdminForm {...props} target={target} />}
    </AdminDialog>
  )
}

function AdminForm<A extends object, N extends string>(props: FormProps<A, N> & { target: A }) {
  const baseId = useId()
  const [values, setValues] = useState<Record<N, string>>(() =>
    props.initial?.(props.target) ??
      Object.fromEntries(
        props.fields.map(({ name }) => [name, String((props.target as Record<string, unknown>)[name] ?? "")])
      ) as Record<N, string>
  )
  const { error, pending: busy, run } = useAction()
  const missing = props.fields.some((field) => field.required === true && values[field.name].trim() === "")

  const submit = () =>
    run(() => props.onSubmit(props.target, values), () => {
      props.onClose()
      props.onDone()
    })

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
        const value = values[field.name]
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
      <AdminFormFooter
        busy={busy}
        disabled={missing}
        error={error}
        label={props.submitLabel ?? "Simpan"}
        onCancel={props.onClose}
      />
    </form>
  )
}

export const textOrNull = (value: string): string | null => value.trim() || null
