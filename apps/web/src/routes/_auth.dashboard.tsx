import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router"
import { displayExamTitle, type Grade } from "@teacher-exam/shared"
import { Badge, Button } from "@teacher-exam/ui"
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckSquare,
  Copy,
  FolderOpen,
  MonitorPlay,
  Pencil,
  PrinterIcon,
  Sparkles
} from "lucide-react"
import { type ReactNode, useMemo } from "react"
import { CurriculumTipsCard } from "../components/dashboard/curriculum-tips-card.js"
import { MiniPaperPreview } from "../components/dashboard/mini-paper-preview.js"
import { StatSummary } from "../components/dashboard/stat-summary.js"
import {
  ExamListDialogs,
  examToSheetRow,
  SheetTable,
  useSheetPreview,
  useSheetTableHandlers
} from "../components/sheet/index.js"
import { useToastAction } from "../hooks/use-action.js"
import { useDuplicateExam } from "../hooks/use-duplicate-exam.js"
import { api, unwrapApiEither } from "../lib/api.js"
import {
  formatAcademicPeriod,
  generateCardDescription,
  heroCurriculumParagraph,
  readyGradeLabel,
  readySubjectMetas,
  resolveTipsContext
} from "../lib/dashboard-copy.js"
import { formatDate, formatTodayLong, getGreetingTime } from "../lib/dashboard-format.js"
import { computeStats, computeWeeklyActivity } from "../lib/dashboard-selectors.js"
import { DELIVERY_ENABLED, KOREKSI_DISABLED_TITLE, KOREKSI_ENABLED } from "../lib/feature-flags.js"
import { serverErrorOr } from "../lib/server-error.js"

export const Route = createFileRoute("/_auth/dashboard")({
  loader: async () => {
    const [examsResult, catalogResult] = await Promise.all([api.exams.list(), api.curriculum.catalog()])
    const exams = unwrapApiEither(examsResult)
    const catalog = unwrapApiEither(catalogResult)
    const lastExam = exams[0]
    const tipsContext = resolveTipsContext(
      catalog,
      lastExam?.subject
        ? { subject: lastExam.subject, grade: lastExam.grade as Grade }
        : null
    )
    const tips = unwrapApiEither(await api.curriculum.tips(tipsContext))
    return { exams, catalog, tips }
  },
  pendingComponent: DashboardSkeleton,
  errorComponent: DashboardError,
  component: DashboardPage
})

type ActionCard = {
  to: "/generate" | "/history" | "/bank-soal" | "/templates" | null
  iconClass: string
  ctaColor?: string
  icon: typeof Sparkles
  title: string
  description: string | null
  cta?: string
  cardBg?: string
}

const ACTION_CARDS: ReadonlyArray<ActionCard> = [
  {
    to: "/generate",
    iconClass: "bg-primary-600 text-white",
    ctaColor: "text-primary-700",
    icon: Sparkles,
    title: "Generate Lembar (AI)",
    description: null,
    cta: "Mulai generate",
    cardBg: "bg-gradient-to-b from-white to-primary-50 border-primary-100"
  },
  {
    to: "/history",
    iconClass: "bg-secondary-50 text-secondary-700",
    ctaColor: "text-secondary-700",
    icon: FolderOpen,
    title: "Riwayat Ujian",
    description: "Lihat lembar tersimpan. Cetak ulang, duplikat, atau buka koreksi cepat untuk ujian yang sudah final.",
    cta: "Buka riwayat"
  },
  {
    to: "/bank-soal",
    iconClass: "bg-info-bg text-info-fg",
    ctaColor: "text-info-fg",
    icon: BookOpen,
    title: "Bank Soal",
    description:
      "Soal dari generate otomatis tersimpan di bank dan otomatis tampil di Bank Publik untuk dipakai guru lain.",
    cta: "Buka bank soal"
  },
  {
    to: "/templates",
    iconClass: "bg-accent-50 text-accent-700",
    ctaColor: "text-accent-700",
    icon: Copy,
    title: "Template",
    description: "Simpan konfigurasi generate (mapel, kelas, topik, komposisi) dan jalankan ulang dalam satu klik.",
    cta: "Buka template"
  },
  {
    to: null,
    iconClass: "bg-accent-50 text-accent-700",
    icon: CheckSquare,
    title: "Koreksi Cepat",
    description: "Input jawaban murid, skor dihitung otomatis terhadap kunci. Rekap kelas per sesi siap dicetak."
  }
]

function Meta({ children, label }: { label: string; children: ReactNode }) {
  return (
    <span>
      <span className="text-text-tertiary mr-1">{label}:</span>
      {children}
    </span>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-10 animate-pulse">
      <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-6">
        <div className="h-52 rounded-lg bg-kertas-100" />
        <div className="h-52 rounded-lg bg-kertas-100" />
      </div>
      <div className="h-10 w-60 rounded bg-kertas-100" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="h-48 rounded-md bg-kertas-100" />
        <div className="h-48 rounded-md bg-kertas-100" />
        <div className="h-48 rounded-md bg-kertas-100" />
      </div>
      <div className="h-64 rounded-md bg-kertas-100" />
      <div className="h-48 rounded-md bg-kertas-100" />
    </div>
  )
}

function DashboardError({ error }: { error: Error }) {
  const router = useRouter()
  return (
    <div className="py-20 text-center space-y-3">
      <p className="text-body text-danger-700">
        {error.message || "Gagal memuat data dashboard"}
      </p>
      <Button variant="secondary" size="sm" onClick={() => void router.invalidate()}>
        Coba lagi
      </Button>
    </div>
  )
}

function DashboardPage() {
  const { user } = Route.useRouteContext()
  const { catalog, exams, tips } = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()
  const action = useToastAction()
  const duplicate = useDuplicateExam()
  const sheetPreview = useSheetPreview()

  const stats = useMemo(() => computeStats(exams), [exams])
  const weekly = useMemo(() => computeWeeklyActivity(exams, new Date()), [exams])
  const recent = useMemo(() => exams.slice(0, 5).map((exam) => examToSheetRow(exam)), [exams])
  const lastExam = exams[0]
  const lastRow = recent[0]
  const isFinal = lastExam?.status === "final"

  const sheetHandlers = useSheetTableHandlers({
    preview: sheetPreview.openPreview,
    duplicate: (row) => {
      const exam = exams.find((e) => e.id === row.id)
      if (exam) duplicate.openFor(exam)
    },
    delete: ({ id }) =>
      void action.run(() => api.exams.remove(id), {
        success: "Lembar berhasil dihapus",
        error: serverErrorOr("Gagal menghapus lembar"),
        onSuccess: () => router.invalidate()
      })
  })

  const firstName = user.name.split(" ")[0] ?? user.name

  return (
    <div className="space-y-10">
      <section
        className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-6 items-stretch animate-fade-up-stagger"
        style={{ "--index": 0 } as React.CSSProperties}
      >
        <div className="relative overflow-hidden rounded-lg border border-border-default bg-white p-7">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: "radial-gradient(ellipse 1200px 360px at -10% -40%, rgba(180,35,24,0.07), transparent 60%)"
            }}
          />

          <div className="relative">
            <div className="text-caption font-semibold tracking-wider uppercase text-primary-700">
              {formatAcademicPeriod(new Date())}
            </div>

            <h1 className="text-h1 font-bold text-text-primary mt-2 mb-1.5">
              Selamat {getGreetingTime()}, {firstName}!
            </h1>

            <p className="text-body text-text-secondary max-w-[560px]">
              {heroCurriculumParagraph(catalog)}
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              <Badge variant="pill">
                <span className="w-1.5 h-1.5 rounded-full bg-primary-600 inline-block" />
                Kurikulum Merdeka · {readyGradeLabel(catalog)}
              </Badge>
              {readySubjectMetas(catalog).map((subject) => (
                <Badge key={subject.value} variant={subject.badgeVariant}>
                  {subject.label}
                </Badge>
              ))}
              <Badge variant="pill">
                <CalendarDays size={11} />
                {formatTodayLong()}
              </Badge>
            </div>
          </div>

          <img
            src="/assets/kop-stamp.svg"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-8 -right-8 w-44 opacity-[0.07] rotate-[-8deg]"
          />
        </div>

        <StatSummary stats={stats} weekly={weekly} />
      </section>

      <section
        className="animate-fade-up-stagger"
        style={{ "--index": 1 } as React.CSSProperties}
      >
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-h2 font-bold text-text-primary">Apa yang ingin Anda kerjakan?</h2>
          <span className="text-body-sm text-text-tertiary hidden sm:block">Tiga alur inti</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {ACTION_CARDS.map((card) => {
            const Icon = card.icon
            const primary = card.to === "/generate"
            const disabled = card.to === null
            const cardBg = card.cardBg ?? "bg-bg-surface border-border-default"
            const cardContent = (
              <>
                {primary ?
                  (
                    <div
                      className="pointer-events-none absolute -right-10 -top-10 w-40 h-40"
                      style={{
                        background: "radial-gradient(closest-side, rgba(180,35,24,0.10), transparent 70%)"
                      }}
                    />
                  ) :
                  null}

                <div className="flex items-start justify-between mb-4">
                  <div
                    className={`w-11 h-11 rounded-[12px] flex items-center justify-center ${card.iconClass}`}
                  >
                    <Icon size={22} />
                  </div>
                  {disabled ?
                    (
                      <span className="text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-kertas-100 text-text-tertiary border border-border-default">
                        Segera hadir
                      </span>
                    ) :
                    null}
                </div>

                <h3 className="text-h3 font-semibold text-text-primary mb-1">
                  {card.title}
                  {primary ?
                    (
                      <kbd className="ml-2 font-mono text-[11px] px-1.5 py-0.5 bg-white border border-border-default rounded-xs text-text-secondary align-middle">
                        G
                      </kbd>
                    ) :
                    null}
                </h3>

                <p className="text-body-sm text-text-secondary leading-relaxed m-0 max-w-[42ch]">
                  {card.description ?? generateCardDescription(catalog)}
                </p>

                <span
                  className={`mt-5 inline-flex items-center gap-1.5 text-body-sm font-semibold ${
                    disabled ? "text-text-tertiary" : card.ctaColor
                  }`}
                >
                  {disabled ? "Belum tersedia" : card.cta}
                  {disabled ? null : (
                    <ArrowRight
                      size={14}
                      className="transition-transform duration-[180ms] group-hover:translate-x-1"
                    />
                  )}
                </span>
              </>
            )

            if (card.to === null) {
              return (
                <div
                  key={card.title}
                  className={`relative flex flex-col p-6 rounded-md border overflow-hidden opacity-60 cursor-not-allowed select-none ${cardBg}`}
                  aria-disabled="true"
                >
                  {cardContent}
                </div>
              )
            }

            return (
              <Link
                key={card.title}
                to={card.to}
                className={`group relative flex flex-col p-6 rounded-md border overflow-hidden cursor-pointer transition-all duration-[180ms] hover:-translate-y-0.5 hover:shadow-md hover:border-primary-200 ${cardBg}`}
              >
                {cardContent}
              </Link>
            )
          })}
        </div>
      </section>

      <section
        className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-6 animate-fade-up-stagger"
        style={{ "--index": 2 } as React.CSSProperties}
      >
        <div className="bg-bg-surface border border-border-default rounded-md p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-caption font-semibold tracking-wider uppercase text-text-tertiary m-0">
              Lembar Terakhir Dibuat
            </h3>
            <Link
              to="/history"
              className="text-body-sm font-medium text-primary-700 hover:underline"
            >
              Semua lembar →
            </Link>
          </div>

          {lastExam && lastRow ?
            (
              <div className="flex gap-5 p-4 bg-kertas-50 border border-border-default rounded-sm">
                <div className="w-[140px] shrink-0 hidden sm:block">
                  <MiniPaperPreview exam={lastExam} />
                </div>

                <div className="flex flex-col min-w-0">
                  <h4 className="text-h3 font-bold text-text-primary m-0 mb-2 leading-snug">
                    {displayExamTitle(lastExam.title)}
                  </h4>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-text-secondary mb-3">
                    <Meta label="Topik">{lastExam.topics.join(", ")}</Meta>
                    <Meta label="Dibuat">{formatDate(lastExam.createdAt)}</Meta>
                    {lastExam.durationMinutes !== null ?
                      <Meta label="Durasi">{lastExam.durationMinutes} menit</Meta> :
                      null}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant={isFinal ? "success" : "warning"}>
                      <span className="w-1.5 h-1.5 rounded-full bg-current inline-block" />
                      {isFinal ? "Final" : "Draft"}
                    </Badge>
                    {isFinal ? <Badge variant="secondary">Siap cetak</Badge> : null}
                  </div>

                  <p className="text-body-sm text-text-secondary m-0 mt-3 leading-snug">
                    {isFinal
                      ? "Semua soal siap. Unduh atau cetak soal dan lembar jawaban dalam satu file untuk siswa. Kunci jawaban diunduh atau dicetak terpisah."
                      : "Lembar ini masih draft. Selesaikan review sebelum mengunduh atau mencetaknya."}
                  </p>

                  <div className="flex gap-2 flex-wrap mt-4">
                    {isFinal ?
                      (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => void navigate({ to: "/preview", search: { examId: lastExam.id } })}
                          >
                            <PrinterIcon size={13} />
                            Cetak lembar
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!KOREKSI_ENABLED}
                            title={KOREKSI_ENABLED ? undefined : KOREKSI_DISABLED_TITLE}
                            onClick={() => sheetHandlers.correction?.(lastRow)}
                          >
                            <CheckSquare size={13} />
                            Koreksi
                          </Button>
                          {DELIVERY_ENABLED && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => sheetHandlers["online-exam"]?.(lastRow)}
                            >
                              <MonitorPlay size={13} />
                              Ujian online
                            </Button>
                          )}
                          {DELIVERY_ENABLED && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                void navigate({
                                  to: "/analytics",
                                  search: { examId: lastExam.id }
                                })}
                            >
                              <BarChart3 size={13} />
                              Analitik
                            </Button>
                          )}
                        </>
                      ) :
                      (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => sheetHandlers.edit?.(lastRow)}
                        >
                          <Pencil size={13} />
                          Edit
                        </Button>
                      )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => duplicate.openFor(lastExam)}
                    >
                      <Copy size={13} />
                      Duplikat
                    </Button>
                  </div>
                </div>
              </div>
            ) :
            (
              <div className="py-10 text-center text-text-tertiary text-body-sm">
                Belum ada lembar ujian. Mulai generate lembar pertama Anda.
              </div>
            )}
        </div>

        <CurriculumTipsCard tips={tips} />
      </section>

      <section
        className="animate-fade-up-stagger"
        style={{ "--index": 3 } as React.CSSProperties}
      >
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-h2 font-bold text-text-primary">Riwayat terbaru</h2>
          <span className="text-body-sm text-text-tertiary">
            {recent.length} dari {stats.totalSheets} · urut terbaru
          </span>
        </div>

        {recent.length > 0 ?
          (
            <>
              <SheetTable variant="dashboard-recent" rows={recent} handlers={sheetHandlers} />
              <div className="flex items-center justify-between px-5 py-3.5 bg-kertas-50 border border-t border-border-default rounded-b-md -mt-px">
                <span className="text-body-sm text-text-tertiary">
                  Tampilkan {recent.length} dari {stats.totalSheets} lembar
                </span>
                <Link to="/history" className="text-body-sm font-semibold text-primary-700 hover:underline">
                  Lihat semua riwayat →
                </Link>
              </div>
            </>
          ) :
          (
            <div className="py-8 text-center text-text-tertiary text-body-sm border border-border-default rounded-md bg-bg-surface">
              Belum ada riwayat ujian.
            </div>
          )}
      </section>

      <ExamListDialogs duplicate={duplicate} sheetPreview={sheetPreview} />
    </div>
  )
}
