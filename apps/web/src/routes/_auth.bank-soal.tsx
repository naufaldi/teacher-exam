import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { brandExamId } from "@teacher-exam/shared"
import { LoadingSpinner, PageHeader } from "@teacher-exam/ui"
import { useState } from "react"
import { BankBrowser, useBank } from "../components/bank/bank-browser.js"
import { BankStatsSummary } from "../components/bank/bank-stats-summary.js"
import { HistoryPaginationFooter } from "../components/history/history-pagination.js"
import { api } from "../lib/api.js"

export const Route = createFileRoute("/_auth/bank-soal")({
  component: BankSoalPage
})

function BankSoalPage() {
  const navigate = useNavigate()
  const bank = useBank("mine", 8)
  const [useSheetLoadingId, setUseSheetLoadingId] = useState<string | null>(null)
  const { filters, items } = bank

  if (!bank.loaded) return <LoadingSpinner message="Memuat bank soal…" />

  return (
    <div className="space-y-8 pb-8">
      <PageHeader
        title="Bank Soal"
        subtitle="Lembar ujian yang sudah Final otomatis tersimpan di Bank Saya dan tampil di Bank Publik agar guru lain bisa memakainya utuh."
      />

      {bank.tab === "mine" ? <BankStatsSummary items={items} /> : null}

      <section className="space-y-4 animate-fade-up-stagger" style={{ "--index": 1 } as React.CSSProperties}>
        <BankBrowser
          bank={bank}
          useSheetLoadingId={useSheetLoadingId}
          handlers={{
            "use-sheet": (row) => {
              setUseSheetLoadingId(row.id)
              void bank.run(
                () =>
                  api.bank.useSheet({ sourceExamId: brandExamId(row.id) }).finally(() => setUseSheetLoadingId(null)),
                (copy) =>
                  void navigate({ to: "/review", search: { examId: copy.examId, mode: copy.reviewMode ?? "fast" } })
              )
            },
            "toggle-public": (row) =>
              void bank.run(() => api.bank.updateSheet(row.id, { isPublic: !row.isPublic }), bank.replace)
          }}
          pagination={
            <HistoryPaginationFooter
              shown={items.length}
              page={filters.page}
              pageSize={filters.limit}
              totalItems={bank.total}
              onPageChange={filters.setPage}
              onPageSizeChange={filters.changeLimit}
            />
          }
        />
      </section>
    </div>
  )
}
