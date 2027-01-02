import { type BankSheet, resolveExamSubjectLabel } from "@teacher-exam/shared"

export function BankStatsSummary({ items }: { items: ReadonlyArray<Pick<BankSheet, "subject" | "subjectLabel">> }) {
  if (items.length === 0) return null

  const totals = new Map<string, number>()
  for (const { subject, subjectLabel } of items) {
    const label = resolveExamSubjectLabel({ subject, subjectLabel })
    totals.set(label, (totals.get(label) ?? 0) + 1)
  }
  const parts = [...totals.entries()].map(([label, count]) => `${count} ${label}`)

  return (
    <div className="rounded-md border border-border-default bg-kertas-50 px-4 py-3">
      <p className="text-body-sm text-text-secondary">
        <span className="font-semibold text-text-primary">{items.length}</span> lembar tersimpan — {parts.join(", ")}
      </p>
    </div>
  )
}
