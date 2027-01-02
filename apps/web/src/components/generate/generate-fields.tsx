import { Label, RadioGroup, RadioGroupItem, Separator } from "@teacher-exam/ui"
import type { CSSProperties, ReactNode } from "react"

/** Staggered entrance animation for the block at `index`. */
export const stagger = (index: number) => ({ "--index": index }) as CSSProperties

/** Titled group of Generate form fields. */
export function FormSection({ children, index, label }: { index: number; label: string; children: ReactNode }) {
  return (
    <section className="animate-fade-up-stagger space-y-5" style={stagger(index)}>
      <div className="flex items-center gap-3 mb-5">
        <span className="text-caption font-semibold tracking-wider uppercase text-text-tertiary whitespace-nowrap">
          {label}
        </span>
        <Separator className="flex-1" />
      </div>
      {children}
    </section>
  )
}

/** Hint or error under a form field. */
export function FieldNote(
  { alert, children, tone = "text-text-tertiary" }: { tone?: string; alert?: boolean; children: ReactNode }
) {
  return <p className={`text-caption ${tone}`} role={alert ? "alert" : undefined}>{children}</p>
}

type Choice<T> = { value: T; label: string; sublabel: string }

/** Two-column grid of selectable cards. */
export function ChoiceCards<T extends string>(
  { hintClass, idPrefix, label, onChange, options, padding, titled, value }: {
    idPrefix: string
    label: string
    value: T
    options: ReadonlyArray<Choice<T>>
    onChange: (value: T) => void
    padding: string
    hintClass: string
    titled?: boolean
  }
) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <RadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
        <div className="grid grid-cols-2 gap-3">
          {options.map((option) => (
            <Label
              key={option.value}
              htmlFor={`${idPrefix}-${option.value}`}
              title={titled ? option.sublabel : undefined}
              className={`flex flex-col gap-1 ${padding} rounded-sm border cursor-pointer transition-all duration-[180ms] ${
                value === option.value
                  ? "border-primary-600 bg-primary-50"
                  : "border-border-ui bg-bg-surface hover:bg-bg-muted hover:-translate-y-0.5 hover:shadow-md"
              }`}
            >
              <RadioGroupItem value={option.value} id={`${idPrefix}-${option.value}`} className="sr-only" />
              <span className="text-body font-medium text-text-primary">{option.label}</span>
              <span className={`${hintClass} text-text-tertiary`}>{option.sublabel}</span>
            </Label>
          ))}
        </div>
      </RadioGroup>
    </div>
  )
}

/** Label and value on one line of the configuration summary. */
export function SummaryRow(
  { align = "items-center", children, label }: { label: string; align?: string; children: ReactNode }
) {
  return (
    <div className={`flex justify-between ${align} gap-2`}>
      <span className="text-text-tertiary shrink-0">{label}</span>
      {children}
    </div>
  )
}
