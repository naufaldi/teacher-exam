import { createFileRoute, Link } from "@tanstack/react-router"
import { Button, PageHeader } from "@teacher-exam/ui"
import { BankBrowser, useBank } from "../components/bank/bank-browser.js"
import { PublicPageShell } from "../components/layout/public-page-shell.js"

export const Route = createFileRoute("/bank-soal-publik")({
  component: BankSoalPublikPage
})

function BankSoalPublikPage() {
  const bank = useBank("public", 20)
  const { page, setPage } = bank.filters
  const { totalPages } = bank

  return (
    <PublicPageShell>
      <div className="space-y-6">
        <div className="rounded-md border border-info-border bg-info-bg px-4 py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-body-sm text-text-secondary">
            Jelajahi lembar ujian publik dari guru lain. Login untuk memakai lembar utuh di ujian Anda.
          </p>
          <Button asChild variant="primary" size="sm">
            <Link to="/">Login untuk pakai lembar</Link>
          </Button>
        </div>

        <PageHeader
          title="Bank Soal Publik"
          subtitle="Lembar ujian final yang dibagikan guru lain. Pratinjau read-only — login untuk Pakai lembar."
        />

        <BankBrowser
          bank={bank}
          visitor
          pagination={totalPages > 1 ?
            (
              <div className="flex items-center justify-between pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Sebelumnya
                </Button>
                <span className="text-body-sm text-text-secondary">
                  Halaman {page} / {totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Berikutnya
                </Button>
              </div>
            ) :
            null}
        />
      </div>
    </PublicPageShell>
  )
}
