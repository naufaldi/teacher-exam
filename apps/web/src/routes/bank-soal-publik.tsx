import { createFileRoute, Link } from "@tanstack/react-router"
import type { PublicBankSheet } from "@teacher-exam/shared"
import { Button, EmptyState, LoadingSpinner, PageHeader } from "@teacher-exam/ui"
import { BookOpen } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { BankToolbar } from "../components/bank/bank-toolbar.js"
import { useBankFilters } from "../components/bank/use-bank-filters.js"
import { PublicPageShell } from "../components/layout/public-page-shell.js"
import {
  bankSheetToSheetRow,
  SheetPreviewDialog,
  SheetTable,
  useSheetPreview,
  useSheetTableHandlers
} from "../components/sheet/index.js"
import { api, unwrapApiEither } from "../lib/api.js"

export const Route = createFileRoute("/bank-soal-publik")({
  component: BankSoalPublikPage
})

function BankSoalPublikPage() {
  const [items, setItems] = useState<Array<PublicBankSheet>>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const sheetPreview = useSheetPreview()
  const filters = useBankFilters({ includeAuthor: true, limit: 20 })
  const { isFiltered, page, query, setPage } = filters

  const loadBank = useCallback(() => {
    setLoading(true)
    setError(null)
    api.bank
      .browsePublicSheets(query)
      .then((result) => {
        const response = unwrapApiEither(result)
        setItems([...response.data])
        setTotal(response.total)
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Gagal memuat bank soal publik")
      })
      .finally(() => {
        setLoading(false)
      })
  }, [query])

  useEffect(() => {
    loadBank()
  }, [loadBank])

  const totalPages = Math.max(1, Math.ceil(total / 20))
  const displayRows = items.map((item) => bankSheetToSheetRow(item))

  const sheetHandlers = useSheetTableHandlers({
    onPreview: sheetPreview.openPreview,
    onDuplicate: () => {},
    onDelete: async () => {}
  })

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

        <BankToolbar
          search={filters.search}
          subject={filters.subject}
          grade={filters.grade}
          difficulty={filters.difficulty}
          topic={filters.topic}
          author={filters.author}
          sort={filters.sort}
          showAuthorFilter
          itemLabel="lembar"
          isFiltered={isFiltered}
          matchCount={items.length}
          totalCount={total}
          onSearchChange={filters.onSearchChange}
          onSubjectChange={filters.onSubjectChange}
          onGradeChange={filters.onGradeChange}
          onDifficultyChange={filters.onDifficultyChange}
          onTopicChange={filters.onTopicChange}
          onAuthorChange={filters.onAuthorChange}
          onSortChange={filters.onSortChange}
          onReset={filters.reset}
        />

        {loading ?
          (
            <div className="flex justify-center py-16">
              <LoadingSpinner />
            </div>
          ) :
          null}

        {!loading && error ?
          (
            <EmptyState
              title="Gagal memuat bank soal publik"
              description={error}
              action={
                <Button variant="primary" size="md" onClick={loadBank}>
                  Coba lagi
                </Button>
              }
            />
          ) :
          null}

        {!loading && !error && items.length === 0 ?
          (
            <EmptyState
              icon={<BookOpen size={24} className="text-text-tertiary" />}
              title="Belum ada lembar publik"
              description="Lembar akan muncul setelah guru menyelesaikan (Final) ujian."
            />
          ) :
          null}

        {!loading && !error && items.length > 0 ?
          (
            <>
              <SheetTable
                variant="bank-public"
                rows={displayRows}
                readOnly
                handlers={sheetHandlers}
              />
              {totalPages > 1 ?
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
            </>
          ) :
          null}

        <SheetPreviewDialog
          examId={sheetPreview.previewExamId}
          {...(sheetPreview.previewTitle ? { title: sheetPreview.previewTitle } : {})}
          open={sheetPreview.previewOpen}
          onClose={sheetPreview.closePreview}
          showPrintFooter={false}
        />
      </div>
    </PublicPageShell>
  )
}
