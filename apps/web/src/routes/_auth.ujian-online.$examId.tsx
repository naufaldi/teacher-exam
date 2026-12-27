import { createFileRoute, Link } from "@tanstack/react-router"
import type {
  ClassEntity,
  ExamWithQuestions,
  SessionMonitorResponse,
  SessionStatus,
  SessionStudentState,
  TeacherSessionSummary
} from "@teacher-exam/shared"
import { resolveExamSubjectLabel } from "@teacher-exam/shared"
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
  LoadingSpinner,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast
} from "@teacher-exam/ui"
import { Either, Match } from "effect"
import { ArrowLeft, BarChart3, CheckSquare, Copy, Lock, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { ComingSoonPage } from "../components/coming-soon-page.js"
import type { ApiClientFailure } from "../lib/api-errors.js"
import { api, unwrapApiEither } from "../lib/api.js"
import { DELIVERY_ENABLED } from "../lib/feature-flags.js"
import { monitorScoreLabel } from "../lib/session-score.js"

export const Route = createFileRoute("/_auth/ujian-online/$examId")({
  loader: async ({ params }) => unwrapApiEither(await api.exams.get(params.examId)),
  component: OnlineExamRoute
})

const MONITOR_REFRESH_MS = 15_000

function OnlineExamRoute() {
  if (!DELIVERY_ENABLED) {
    return (
      <ComingSoonPage
        title="Ujian online"
        subtitle="Jadwalkan ujian, bagikan tautan ke siswa, dan pantau jawaban mereka."
        icon={<CheckSquare size={24} className="text-text-tertiary" />}
      />
    )
  }
  return <OnlineExamPage />
}

function pad(n: number): string {
  return String(n).padStart(2, "0")
}

export function toLocalInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${
    pad(date.getMinutes())
  }`
}

function defaultWindow(now: Date): { opensAt: string; closesAt: string } {
  const opens = new Date(now)
  opens.setSeconds(0, 0)
  opens.setMinutes(Math.ceil((opens.getMinutes() + 1) / 5) * 5)
  const closes = new Date(opens.getTime() + 2 * 60 * 60_000)
  return { opensAt: toLocalInputValue(opens), closesAt: toLocalInputValue(closes) }
}

function formatWindow(opensAt: string, closesAt: string): string {
  const opens = new Date(opensAt)
  const closes = new Date(closesAt)
  const day = opens.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" })
  const time = (d: Date) => d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
  const sameDay = opens.toDateString() === closes.toDateString()
  if (sameDay) return `${day}, ${time(opens)}–${time(closes)}`
  const closeDay = closes.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" })
  return `${day} ${time(opens)} – ${closeDay} ${time(closes)}`
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
}

function sessionLink(code: string): string {
  return `${window.location.origin}/ujian/${code}`
}

function StatusBadge({ status }: { status: SessionStatus }) {
  return Match.value(status).pipe(
    Match.when("scheduled", () => <Badge variant="info">Terjadwal</Badge>),
    Match.when("open", () => <Badge variant="success">Berlangsung</Badge>),
    Match.when("closed", () => <Badge variant="secondary">Selesai</Badge>),
    Match.exhaustive
  )
}

function StudentStateLabel({ state }: { state: SessionStudentState }) {
  return Match.value(state).pipe(
    Match.when("in_progress", () => <span className="text-info-fg">Mengerjakan</span>),
    Match.when("submitted", () => <span className="text-success-fg">Terkumpul</span>),
    Match.when("expired", () => <span className="text-warning-fg">Waktu habis</span>),
    Match.exhaustive
  )
}

function failureMessage(failure: ApiClientFailure, fallback: string): string {
  return failure._tag === "ApiClientError" && failure.status === 400 && failure.message.length < 120
    ? failure.message
    : fallback
}

function OnlineExamPage() {
  const exam = Route.useLoaderData()
  const { toast } = useToast()
  const [sessions, setSessions] = useState<ReadonlyArray<TeacherSessionSummary> | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const loadSessions = useCallback(async () => {
    const result = await api.sessions.listByExam(exam.id)
    if (Either.isLeft(result)) {
      setLoadError(true)
      return
    }
    setLoadError(false)
    setSessions(result.right)
    setSelectedId((current) => current ?? result.right[0]?.id ?? null)
  }, [exam.id])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  const subjectLabel = resolveExamSubjectLabel(exam)
  const selected = sessions?.find((s) => s.id === selectedId) ?? null

  return (
    <div className="space-y-8 min-w-0">
      <div className="space-y-3">
        <Link
          to="/history"
          className="inline-flex items-center gap-1 text-body-sm text-text-secondary hover:text-text-primary transition-colors"
        >
          <ArrowLeft size={16} />
          Riwayat
        </Link>
        <div className="space-y-1">
          <h1 className="text-h2 font-bold text-text-primary">Ujian online</h1>
          <p className="text-body text-text-secondary">
            {subjectLabel} · Kelas {exam.grade} · {exam.questions.length} soal
          </p>
        </div>
      </div>

      {exam.status !== "final" ?
        (
          <EmptyState
            title="Finalisasi lembar dulu"
            description="Ujian online hanya bisa dijadwalkan untuk lembar yang sudah final."
            className="py-12"
          />
        ) :
        (
          <>
            {exam.bankedAt ? <BankNotice exam={exam} /> : null}
            <ScheduleForm
              exam={exam}
              onScheduled={(session) => {
                setSelectedId(session.id)
                void loadSessions()
                toast({ title: "Sesi dijadwalkan", description: `Kode ${session.sessionCode}` })
              }}
            />
            <section className="space-y-3" aria-labelledby="session-list-heading">
              <h2 id="session-list-heading" className="text-h4 font-semibold text-text-primary">Sesi</h2>
              {loadError ?
                (
                  <div className="flex items-center gap-3 text-body-sm text-text-secondary">
                    Gagal memuat sesi.
                    <Button variant="secondary" size="sm" onClick={() => void loadSessions()}>Coba lagi</Button>
                  </div>
                ) :
                sessions === null ?
                <LoadingSpinner message="Memuat sesi..." /> :
                sessions.length === 0 ?
                (
                  <p className="text-body-sm text-text-secondary">
                    Belum ada sesi. Jadwalkan sesi di atas, lalu bagikan tautannya ke siswa.
                  </p>
                ) :
                (
                  <ul className="grid gap-3 md:grid-cols-2">
                    {sessions.map((session) => (
                      <li key={session.id}>
                        <SessionCard
                          session={session}
                          selected={session.id === selectedId}
                          onSelect={() => setSelectedId(session.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
            </section>
            {selected ?
              (
                <MonitorPanel
                  key={selected.id}
                  examId={exam.id}
                  session={selected}
                  onChanged={() => void loadSessions()}
                />
              ) :
              null}
          </>
        )}
    </div>
  )
}

function BankNotice({ exam }: { exam: ExamWithQuestions }) {
  const { toast } = useToast()
  const [isPublic, setIsPublic] = useState<boolean | null>(null)
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.bank.getSheet(exam.id).then((result) => {
      setIsPublic(Either.isRight(result) ? result.right.isPublic : false)
    })
  }, [exam.id])

  async function hide() {
    setBusy(true)
    const result = await api.bank.updateSheet(exam.id, { isPublic: false })
    setBusy(false)
    if (Either.isLeft(result)) {
      toast({ title: "Gagal menyembunyikan lembar", variant: "error" })
      return
    }
    setHidden(true)
  }

  if (isPublic !== true && !hidden) return null

  if (hidden) {
    return (
      <p className="rounded-sm border border-border-ui bg-bg-surface px-4 py-3 text-body-sm text-text-secondary">
        Lembar ini sudah disembunyikan dari Bank Soal publik.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-sm border border-warning-border bg-warning-bg px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex gap-2 text-body-sm text-warning-fg">
        <Lock size={16} className="mt-0.5 shrink-0" aria-hidden />
        <p>
          Lembar ini tampil di Bank Soal publik sejak difinalisasi. Selama sesi terjadwal atau berlangsung, soal dan
          kunci disembunyikan dari guru lain, tetapi yang sudah dilihat sebelumnya tidak bisa ditarik.
        </p>
      </div>
      <Button variant="secondary" size="sm" className="shrink-0" disabled={busy} onClick={() => void hide()}>
        Sembunyikan dari Bank Soal
      </Button>
    </div>
  )
}

function ScheduleForm({
  exam,
  onScheduled
}: {
  exam: ExamWithQuestions
  onScheduled: (session: { id: string; sessionCode: string }) => void
}) {
  const [classes, setClasses] = useState<ReadonlyArray<ClassEntity> | null>(null)
  const [classId, setClassId] = useState("")
  const [window_, setWindow] = useState(() => defaultWindow(new Date()))
  const [duration, setDuration] = useState(String(exam.durationMinutes ?? 60))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void api.classes.list().then((result) => {
      if (Either.isLeft(result)) {
        setClasses([])
        return
      }
      setClasses(result.right)
      if (result.right.length === 1) setClassId(result.right[0]!.id)
    })
  }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    const opens = new Date(window_.opensAt)
    const closes = new Date(window_.closesAt)
    const minutes = Number(duration)
    if (classId === "") return setError("Pilih kelas yang akan mengikuti ujian.")
    if (Number.isNaN(opens.getTime()) || Number.isNaN(closes.getTime())) {
      return setError("Isi waktu buka dan tutup.")
    }
    if (closes.getTime() <= opens.getTime()) return setError("Waktu tutup harus setelah waktu buka.")
    if (!Number.isInteger(minutes) || minutes < 1) return setError("Durasi minimal 1 menit.")
    setSaving(true)
    const result = await api.sessions.create(exam.id, {
      classId: classId as never,
      opensAt: opens.toISOString(),
      closesAt: closes.toISOString(),
      durationMinutes: minutes
    })
    setSaving(false)
    if (Either.isLeft(result)) {
      setError(failureMessage(result.left, "Gagal menjadwalkan sesi. Coba lagi."))
      return
    }
    setWindow(defaultWindow(new Date()))
    onScheduled(result.right)
  }

  if (classes === null) return <LoadingSpinner message="Memuat kelas..." />

  if (classes.length === 0) {
    return (
      <EmptyState
        title="Buat kelas dulu"
        description="Sesi ujian online dijadwalkan untuk satu kelas."
        className="py-10"
        action={
          <Button asChild variant="secondary" size="sm">
            <Link to="/kelas">Buka Kelas</Link>
          </Button>
        }
      />
    )
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-4 rounded-sm border border-border-ui bg-bg-surface p-4 sm:p-5"
      aria-labelledby="schedule-heading"
      noValidate
    >
      <h2 id="schedule-heading" className="text-h4 font-semibold text-text-primary">Jadwalkan sesi</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="session-class">Kelas</Label>
          <Select value={classId} onValueChange={setClassId}>
            <SelectTrigger id="session-class">
              <SelectValue placeholder="Pilih kelas" />
            </SelectTrigger>
            <SelectContent>
              {classes.map((cls) => <SelectItem key={cls.id} value={cls.id}>{cls.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="session-opens">Dibuka</Label>
          <Input
            id="session-opens"
            type="datetime-local"
            className="text-base"
            value={window_.opensAt}
            onChange={(e) => setWindow((w) => ({ ...w, opensAt: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="session-closes">Ditutup</Label>
          <Input
            id="session-closes"
            type="datetime-local"
            className="text-base"
            value={window_.closesAt}
            onChange={(e) => setWindow((w) => ({ ...w, closesAt: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="session-duration">Durasi per siswa (menit)</Label>
          <Input
            id="session-duration"
            type="number"
            inputMode="numeric"
            min={1}
            className="text-base tabular-nums"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-body-sm text-text-tertiary">
          Siswa membuka tautan sesi, mengisi nama, lalu mengerjakan dalam batas durasi.
        </p>
        <Button type="submit" disabled={saving} className="shrink-0">
          {saving ? "Menjadwalkan…" : "Jadwalkan"}
        </Button>
      </div>
      {error ? <p role="alert" className="text-body-sm text-danger-fg">{error}</p> : null}
    </form>
  )
}

function SessionCard({
  onSelect,
  selected,
  session
}: {
  session: TeacherSessionSummary
  selected: boolean
  onSelect: () => void
}) {
  const { toast } = useToast()

  async function copyLink(event: React.MouseEvent) {
    event.stopPropagation()
    try {
      await navigator.clipboard.writeText(sessionLink(session.sessionCode))
      toast({ title: "Tautan disalin" })
    } catch {
      toast({ title: "Salin manual", description: sessionLink(session.sessionCode) })
    }
  }

  return (
    <div
      className={[
        "h-full rounded-sm border bg-bg-surface p-4 space-y-3 transition-colors",
        selected ? "border-primary-600 ring-1 ring-primary-600" : "border-border-ui"
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-h3 font-semibold tracking-wider text-text-primary">{session.sessionCode}</p>
          <p className="text-body-sm text-text-secondary">
            {session.className ?? "Kelas"} · {formatWindow(session.opensAt, session.closesAt)}
          </p>
        </div>
        <StatusBadge status={session.effectiveStatus} />
      </div>
      <dl className="grid grid-cols-3 gap-2 text-body-sm">
        <div>
          <dt className="text-text-tertiary">Bergabung</dt>
          <dd className="font-semibold tabular-nums text-text-primary">{session.joinedCount}</dd>
        </div>
        <div>
          <dt className="text-text-tertiary">Terkumpul</dt>
          <dd className="font-semibold tabular-nums text-text-primary">{session.submittedCount}</dd>
        </div>
        <div>
          <dt className="text-text-tertiary">Dinilai</dt>
          <dd className="font-semibold tabular-nums text-text-primary">{session.gradedCount}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={(e) => void copyLink(e)} className="gap-1.5">
          <Copy size={14} aria-hidden />
          Salin tautan
        </Button>
        <Button variant={selected ? "primary" : "secondary"} size="sm" onClick={onSelect} aria-pressed={selected}>
          {selected ? "Sedang dipantau" : "Pantau"}
        </Button>
      </div>
    </div>
  )
}

function MonitorPanel({
  examId,
  onChanged,
  session
}: {
  examId: string
  session: TeacherSessionSummary
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [data, setData] = useState<SessionMonitorResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<"close" | "grade" | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)

  const load = useCallback(async () => {
    const result = await api.sessions.monitor(session.id)
    if (Either.isLeft(result)) {
      setFailed(true)
      return
    }
    setFailed(false)
    setData(result.right)
  }, [session.id])

  useEffect(() => {
    void load()
  }, [load])

  const status = data?.session.effectiveStatus ?? session.effectiveStatus
  useEffect(() => {
    if (status === "closed") return
    const id = window.setInterval(() => void load(), MONITOR_REFRESH_MS)
    return () => window.clearInterval(id)
  }, [status, load])

  async function closeSession() {
    setBusy("close")
    const result = await api.sessions.close(session.id)
    setBusy(null)
    setConfirmClose(false)
    if (Either.isLeft(result)) {
      toast({ title: "Gagal menutup sesi", variant: "error" })
      return
    }
    await load()
    onChanged()
  }

  async function grade() {
    setBusy("grade")
    const result = await api.results.gradeSession(session.id)
    setBusy(null)
    if (Either.isLeft(result)) {
      toast({ title: "Gagal menilai jawaban", variant: "error" })
      return
    }
    toast({ title: "Penilaian selesai", description: `${result.right.gradedCount} jawaban dinilai` })
    await load()
    onChanged()
  }

  const students = data?.students ?? []
  const gradable = students.some((s) =>
    s.score === null && (s.state === "submitted" || (s.state === "expired" && s.answeredCount > 0))
  )

  return (
    <section className="space-y-4" aria-labelledby="monitor-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="monitor-heading" className="text-h4 font-semibold text-text-primary">
            Pantau sesi {session.sessionCode}
          </h2>
          <p className="text-body-sm text-text-secondary">
            {status === "closed" ?
              "Sesi selesai. Nilai jawaban yang terkumpul atau tersimpan." :
              "Diperbarui otomatis setiap 15 detik."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void load()}>
            <RefreshCw size={14} aria-hidden />
            Muat ulang
          </Button>
          {status !== "closed" ?
            confirmClose ?
              (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setConfirmClose(false)}>Batal</Button>
                  <Button size="sm" disabled={busy !== null} onClick={() => void closeSession()}>
                    {busy === "close" ? "Menutup…" : "Ya, tutup sekarang"}
                  </Button>
                </>
              ) :
              (
                <Button variant="secondary" size="sm" onClick={() => setConfirmClose(true)}>
                  Tutup sesi
                </Button>
              ) :
            null}
          <Button size="sm" disabled={busy !== null || !gradable} onClick={() => void grade()}>
            {busy === "grade" ? "Menilai…" : "Nilai jawaban"}
          </Button>
        </div>
      </div>
      {confirmClose ?
        (
          <p className="text-body-sm text-warning-fg">
            Siswa tidak bisa lagi menyimpan atau mengumpulkan jawaban. Jawaban terakhir yang tersimpan tetap dinilai.
          </p>
        ) :
        null}

      {failed && data === null ?
        <p className="text-body-sm text-text-secondary">Gagal memuat data sesi.</p> :
        data === null ?
        <LoadingSpinner message="Memuat peserta..." /> :
        students.length === 0 ?
        (
          <EmptyState
            title="Belum ada siswa"
            description={status === "scheduled" ?
              `Sesi dibuka ${formatWindow(session.opensAt, session.closesAt)}. Bagikan tautan ke siswa.` :
              "Bagikan tautan sesi ke siswa. Nama mereka muncul di sini begitu mulai mengerjakan."}
            className="py-10"
          />
        ) :
        (
          <div className="overflow-x-auto rounded-sm border border-border-ui">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-3 text-xs sm:px-4">Nama</TableHead>
                  <TableHead className="px-2 text-xs sm:px-4">Status</TableHead>
                  <TableHead className="px-2 text-xs text-right sm:px-4">Dijawab</TableHead>
                  <TableHead className="text-xs hidden sm:table-cell">Mulai</TableHead>
                  <TableHead className="px-3 text-xs text-right sm:px-4">Nilai</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.map((student) => (
                  <TableRow key={student.id}>
                    <TableCell className="px-3 py-2 text-body-sm font-medium text-text-primary max-w-[8rem] truncate sm:max-w-[14rem] sm:px-4">
                      {student.studentName}
                      {student.identifier ?
                        <span className="block text-caption text-text-tertiary">{student.identifier}</span> :
                        null}
                    </TableCell>
                    <TableCell className="px-2 py-2 text-body-sm sm:px-4">
                      <StudentStateLabel state={student.state} />
                    </TableCell>
                    <TableCell className="px-2 py-2 text-body-sm text-right tabular-nums text-text-secondary sm:px-4">
                      {student.answeredCount}/{data.totalQuestions}
                    </TableCell>
                    <TableCell className="py-2 text-body-sm tabular-nums text-text-secondary hidden sm:table-cell">
                      {formatClock(student.joinedAt)}
                    </TableCell>
                    <TableCell
                      className={student.score === null ?
                        "px-3 py-2 text-body-sm text-right text-text-tertiary sm:px-4" :
                        "px-3 py-2 text-body-sm text-right font-semibold tabular-nums text-text-primary sm:px-4"}
                    >
                      {monitorScoreLabel(student)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

      {data && data.session.gradedCount > 0 ?
        (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary" size="sm" className="gap-1.5">
              <Link to="/correction/$examId" params={{ examId }}>
                <CheckSquare size={14} aria-hidden />
                Buka Koreksi
              </Link>
            </Button>
            <Button asChild variant="secondary" size="sm" className="gap-1.5">
              <Link to="/analytics" search={{ examId }}>
                <BarChart3 size={14} aria-hidden />
                Lihat Analitik
              </Link>
            </Button>
          </div>
        ) :
        null}
    </section>
  )
}
