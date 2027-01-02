import { Link } from "@tanstack/react-router"
import type { BankSheet, PublicBankSheet } from "@teacher-exam/shared"
import { Button, EmptyState, LoadingSpinner } from "@teacher-exam/ui"
import { BookOpen } from "lucide-react"
import { type ReactNode, useState } from "react"
import { useAction } from "../../hooks/use-action.js"
import { useApiData } from "../../hooks/use-api-data.js"
import { api } from "../../lib/api.js"
import {
  bankSheetToSheetRow,
  SheetPreviewDialog,
  SheetTable,
  type SheetTableHandlers,
  useSheetPreview,
  useSheetTableHandlers
} from "../sheet/index.js"
import { type BankTab, BankToolbar } from "./bank-toolbar.js"
import { useBankFilters } from "./use-bank-filters.js"

type BankPage = { readonly data: ReadonlyArray<BankSheet | PublicBankSheet>; readonly total: number }

/** Loads one page of a bank listing and keeps the last result of each tab while reloading. */
export function useBank(initialTab: BankTab, initialLimit: number) {
  const [tab, setTab] = useState(initialTab)
  const [pages, setPages] = useState<Partial<Record<BankTab, BankPage["data"]>>>({})
  const [total, setTotal] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const filters = useBankFilters(tab === "public", initialLimit)
  const action = useAction()
  const key = `${tab}:${JSON.stringify(filters.query)}`
  const [actionKey, setActionKey] = useState(key)
  if (actionKey !== key) {
    setActionKey(key)
    action.setError(null)
  }

  const { error, loading, reload } = useApiData<BankPage>(
    () => tab === "mine" ? api.bank.browseSheets(filters.query) : api.bank.browsePublicSheets(filters.query),
    {
      key,
      onLoad: (page) => {
        setPages((prev) => ({ ...prev, [tab]: page.data }))
        setTotal(page.total)
        setLoaded(true)
      },
      onError: () => setLoaded(true)
    }
  )

  return {
    tab,
    changeTab: (next: BankTab) => {
      setTab(next)
      filters.setPage(1)
    },
    filters,
    items: pages[tab] ?? [],
    total,
    totalPages: Math.max(1, Math.ceil(total / filters.limit)),
    loaded,
    loading,
    error: error ?? action.error,
    retry: () => {
      action.setError(null)
      void reload(true)
    },
    run: action.run,
    replace: (updated: BankSheet) =>
      setPages((prev) => ({ ...prev, mine: prev.mine?.map((row) => row.id === updated.id ? updated : row) ?? [] }))
  }
}

const COPY = {
  mine: {
    error: "Gagal memuat bank soal",
    empty: "Bank soal masih kosong",
    hint: "Finalisasi ujian dari Review atau Preview. Lembar Final otomatis masuk ke bank."
  },
  public: {
    error: "Gagal memuat bank soal",
    empty: "Belum ada lembar publik",
    hint: "Lembar Final dari guru lain akan muncul di sini setelah mereka menyelesaikan ujian."
  },
  visitor: {
    error: "Gagal memuat bank soal publik",
    empty: "Belum ada lembar publik",
    hint: "Lembar akan muncul setelah guru menyelesaikan (Final) ujian."
  }
}

type BankBrowserProps = {
  bank: ReturnType<typeof useBank>
  pagination: ReactNode
  visitor?: boolean
  handlers?: SheetTableHandlers
  useSheetLoadingId?: string | null
}

/** Toolbar, results and preview shared by the signed-in and visitor bank pages. */
export function BankBrowser(
  { bank, handlers = {}, pagination, useSheetLoadingId = null, visitor = false }: BankBrowserProps
) {
  const { error, filters, items, loading, tab, total } = bank
  const copy = COPY[visitor ? "visitor" : tab]
  const sheetPreview = useSheetPreview()
  const tableHandlers = useSheetTableHandlers({ preview: sheetPreview.openPreview, ...handlers })

  return (
    <>
      <BankToolbar
        state={filters}
        matchCount={items.length}
        totalCount={total}
        {...(visitor ? {} : { tabs: { value: tab, onChange: bank.changeTab } })}
      />
      {loading ?
        (
          <div className="flex justify-center py-16">
            <LoadingSpinner />
          </div>
        ) :
        error ?
        (
          <EmptyState
            title={copy.error}
            description={error}
            action={<Button variant="primary" size="md" onClick={bank.retry}>Coba lagi</Button>}
          />
        ) :
        items.length === 0 ?
        (
          <EmptyState
            icon={<BookOpen size={24} className="text-text-tertiary" />}
            title={copy.empty}
            description={copy.hint}
            action={tab === "mine" ?
              (
                <Button asChild variant="primary" size="md">
                  <Link to="/generate">Generate ujian</Link>
                </Button>
              ) :
              undefined}
          />
        ) :
        (
          <>
            <SheetTable
              variant={tab === "mine" ? "bank-mine" : "bank-public"}
              rows={items.map((item) => bankSheetToSheetRow(item))}
              readOnly={visitor}
              useSheetLoadingId={useSheetLoadingId}
              handlers={tableHandlers}
            />
            {pagination}
          </>
        )}
      <SheetPreviewDialog {...sheetPreview.dialogProps} showPrintFooter={!visitor} />
    </>
  )
}
