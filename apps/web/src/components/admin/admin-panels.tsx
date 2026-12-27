import type {
  AdminClass,
  AdminExam,
  AdminMaterial,
  AdminSession,
  AdminSubmission,
  AdminTemplate,
  AdminUser,
  Question
} from "@teacher-exam/shared"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast
} from "@teacher-exam/ui"
import { Either } from "effect"
import { type ReactNode, useState } from "react"
import { api } from "../../lib/api"
import { clientErrorMessage } from "../../lib/api-errors"
import { AdminFormDialog, textOrNull } from "./admin-form-dialog"
import { ConfirmDeleteDialog } from "./confirm-delete-dialog"
import { QuestionEditDialog } from "./question-edit-dialog"
import { RosterDialog } from "./roster-dialog"
import { LoadMore, renderLoad, useAdminData, useAdminPages } from "./use-admin-data"

const dateFormat = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" })

function formatDate(iso: string | null): string {
  return iso === null ? "—" : dateFormat.format(new Date(iso))
}

function toLocalInput(iso: string): string {
  const date = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${
    pad(date.getMinutes())
  }`
}

function fromLocalInput(value: string | undefined): string {
  const date = new Date(value ?? "")
  return Number.isNaN(date.getTime()) ? "" : date.toISOString()
}

function SearchBox({ onSearch, placeholder }: { onSearch: (q: string) => void; placeholder: string }) {
  const [value, setValue] = useState("")
  return (
    <form
      role="search"
      className="mb-4 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        onSearch(value)
      }}
    >
      <Input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        className="max-w-sm text-base sm:text-sm"
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" variant="secondary">Cari</Button>
    </form>
  )
}

function TableShell({ children, empty, isEmpty }: { children: ReactNode; empty: string; isEmpty: boolean }) {
  if (isEmpty) return <p className="py-8 text-body-sm text-text-tertiary">{empty}</p>
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Table className="min-w-[760px]">{children}</Table>
    </div>
  )
}

const OVERVIEW_LABELS = [
  ["teachers", "Guru"],
  ["exams", "Lembar soal"],
  ["publicSheets", "Lembar publik"],
  ["questions", "Soal"],
  ["classes", "Kelas"],
  ["students", "Siswa"],
  ["templates", "Template"],
  ["sessions", "Sesi ujian"],
  ["submissions", "Jawaban siswa"],
  ["materials", "Materi PDF"]
] as const

export function OverviewPanel() {
  const { state } = useAdminData(() => api.admin.overview(), "overview")
  return renderLoad(state, (data) => (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {OVERVIEW_LABELS.map(([key, label]) => (
        <div key={key} className="rounded-md border border-border-default bg-bg-surface px-4 py-3">
          <dt className="text-body-sm text-text-tertiary">{label}</dt>
          <dd className="mt-1 text-h3 font-bold tabular-nums text-text-primary">{data[key]}</dd>
        </div>
      ))}
    </dl>
  ))
}

export function UsersPanel({ currentUserId }: { currentUserId: string }) {
  const [q, setQ] = useState("")
  const pages = useAdminPages((offset) => api.admin.users(q, offset), `users:${q}`)
  const { reload, state } = pages
  const [target, setTarget] = useState<AdminUser | null>(null)
  const [editing, setEditing] = useState<AdminUser | null>(null)
  return (
    <>
      <SearchBox onSearch={setQ} placeholder="Cari nama atau email guru" />
      {renderLoad(state, (rows) => (
        <TableShell isEmpty={rows.length === 0} empty="Tidak ada akun yang cocok.">
          <TableHeader>
            <TableRow>
              <TableHead>Akun</TableHead>
              <TableHead>Peran</TableHead>
              <TableHead>Masuk lewat</TableHead>
              <TableHead className="text-right">Lembar</TableHead>
              <TableHead className="text-right">Kelas</TableHead>
              <TableHead>Terakhir masuk</TableHead>
              <TableHead>
                <span className="sr-only">Aksi</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="min-w-[200px]">
                  <div className="font-medium text-text-primary">{row.name}</div>
                  <div className="break-all text-body-sm text-text-tertiary">{row.email}</div>
                </TableCell>
                <TableCell>
                  {row.role === "super_admin" ?
                    <Badge variant="warning">Super admin</Badge> :
                    <Badge variant="secondary">Guru</Badge>}
                </TableCell>
                <TableCell className="text-body-sm">{row.providers.join(", ") || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{row.examCount}</TableCell>
                <TableCell className="text-right tabular-nums">{row.classCount}</TableCell>
                <TableCell className="text-body-sm">{formatDate(row.lastLoginAt)}</TableCell>
                <TableCell className="text-right">
                  {row.role === "teacher" && row.id !== currentUserId ?
                    (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Ubah ${row.email}`}
                          onClick={() => setEditing(row)}
                        >
                          Ubah
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger-fg"
                          aria-label={`Hapus ${row.email}`}
                          onClick={() => setTarget(row)}
                        >
                          Hapus
                        </Button>
                      </div>
                    ) :
                    null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
      <LoadMore {...pages} />
      <AdminFormDialog
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
        title="Ubah profil guru"
        description={`Email ${editing?.email ?? ""}, peran, dan cara masuk tidak bisa diubah dari sini.`}
        fields={[
          { name: "name", label: "Nama", required: true },
          { name: "school", label: "Sekolah" },
          { name: "schoolAddress", label: "Alamat sekolah", kind: "textarea" }
        ]}
        initial={{
          name: editing?.name ?? "",
          school: editing?.school ?? "",
          schoolAddress: editing?.schoolAddress ?? ""
        }}
        onSubmit={(values) =>
          api.admin.updateUser(editing?.id ?? "", {
            expectedUpdatedAt: editing?.updatedAt ?? "",
            name: (values["name"] ?? "").trim(),
            school: textOrNull(values["school"]),
            schoolAddress: textOrNull(values["schoolAddress"])
          })}
        onDone={reload}
      />
      <ConfirmDeleteDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
        title="Hapus akun guru"
        consequence={`Akun ${
          target?.name ?? ""
        } beserta semua lembar, kelas, sesi, dan nilai miliknya akan dihapus. Tindakan ini tercatat di audit dan tidak bisa dibatalkan.`}
        expected={target?.email ?? ""}
        expectedLabel="email"
        onConfirm={(typed) => api.admin.deleteUser(target?.id ?? "", typed)}
        onDone={reload}
      />
    </>
  )
}

const LOCK_NOTES = {
  active_session: "Sesi ujian lembar ini sedang aktif atau terjadwal, jadi soal tidak bisa diubah sekarang.",
  attempts: "Sudah ada jawaban siswa untuk lembar ini, jadi soal dikunci agar nilai yang tercatat tetap sah."
} as const

function ExamQuestionsDialog(
  { exam, onChanged, onClose }: { exam: AdminExam | null; onClose: () => void; onChanged: () => void }
) {
  const [version, setVersion] = useState(0)
  const { state } = useAdminData(
    () => (exam === null ? Promise.resolve(Either.right(null)) : api.admin.exam(exam.id)),
    `exam:${exam?.id ?? ""}:${version}`
  )
  const [editing, setEditing] = useState<{ question: Question; examVersion: string } | null>(null)
  return (
    <>
      <Dialog open={exam !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogContent className="max-h-[85vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{exam?.title ?? ""}</DialogTitle>
            <DialogDescription>Milik {exam?.ownerEmail ?? ""}. Perubahan soal tercatat di audit.</DialogDescription>
          </DialogHeader>
          {renderLoad(state, (detail) =>
            detail === null || detail.questions.length === 0 ?
              <p className="text-body-sm text-text-tertiary">Lembar ini belum punya soal.</p> :
              (
                <>
                  {detail.questionLock === "none" ?
                    null :
                    (
                      <p className="mt-2 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-body-sm text-warning-fg">
                        {LOCK_NOTES[detail.questionLock]}
                      </p>
                    )}
                  <ol className="mt-2 flex flex-col gap-3">
                    {detail.questions.map((q) => (
                      <li key={q.id} className="flex items-start gap-2 text-body-sm text-text-primary">
                        <span className="min-w-0 flex-1 break-words">
                          <span className="mr-2 font-semibold tabular-nums">{q.number}.</span>
                          {q.text}
                        </span>
                        {detail.questionLock === "none" ?
                          (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Ubah soal ${q.number}`}
                              onClick={() => setEditing({ question: q, examVersion: detail.exam.updatedAt })}
                            >
                              Ubah
                            </Button>
                          ) :
                          null}
                      </li>
                    ))}
                  </ol>
                </>
              ))}
        </DialogContent>
      </Dialog>
      <QuestionEditDialog
        question={editing?.question ?? null}
        examVersion={editing?.examVersion ?? ""}
        onClose={() => setEditing(null)}
        onDone={() => {
          setVersion((v) => v + 1)
          onChanged()
        }}
      />
    </>
  )
}

const EXAM_FIELDS = [
  { name: "title", label: "Judul lembar", required: true },
  { name: "examType", label: "Jenis ujian", required: true },
  { name: "schoolName", label: "Nama sekolah" },
  { name: "academicYear", label: "Tahun ajaran" },
  { name: "semester", label: "Semester" },
  { name: "examDate", label: "Tanggal ujian" },
  { name: "instructions", label: "Petunjuk", kind: "textarea" }
] as const

export function ExamsPanel() {
  const { toast } = useToast()
  const [q, setQ] = useState("")
  const pages = useAdminPages((offset) => api.admin.exams(q, offset), `exams:${q}`)
  const { reload, state } = pages
  const [target, setTarget] = useState<AdminExam | null>(null)
  const [viewing, setViewing] = useState<AdminExam | null>(null)
  const [editing, setEditing] = useState<AdminExam | null>(null)

  const toggle = async (exam: AdminExam) => {
    const result = await api.admin.setExamVisibility(exam.id, !exam.isPublic)
    if (Either.isLeft(result)) {
      toast({ variant: "error", title: clientErrorMessage(result.left) })
      return
    }
    toast({
      variant: "success",
      title: exam.isPublic ? "Lembar disembunyikan dari bank publik" : "Lembar dipublikasikan"
    })
    reload()
  }

  return (
    <>
      <SearchBox onSearch={setQ} placeholder="Cari judul lembar atau email guru" />
      {renderLoad(state, (rows) => (
        <TableShell isEmpty={rows.length === 0} empty="Tidak ada lembar yang cocok.">
          <TableHeader>
            <TableRow>
              <TableHead>Lembar</TableHead>
              <TableHead>Pemilik</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Soal</TableHead>
              <TableHead>
                <span className="sr-only">Aksi</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <div className="font-medium text-text-primary">{row.title}</div>
                  <div className="text-body-sm text-text-tertiary">Kelas {row.grade} · {formatDate(row.createdAt)}</div>
                </TableCell>
                <TableCell className="break-all text-body-sm">{row.ownerEmail}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant={row.status === "final" ? "success" : "secondary"}>
                      {row.status === "final" ? "Final" : "Draft"}
                    </Badge>
                    {row.isPublic ? <Badge variant="info">Publik</Badge> : null}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.questionCount}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setViewing(row)}>Soal</Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Ubah lembar ${row.title}`}
                      onClick={() => setEditing(row)}
                    >
                      Ubah
                    </Button>
                    {row.inBank ?
                      (
                        <Button size="sm" variant="ghost" onClick={() => void toggle(row)}>
                          {row.isPublic ? "Sembunyikan" : "Publikasikan"}
                        </Button>
                      ) :
                      null}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      aria-label={`Hapus lembar ${row.title}`}
                      onClick={() => setTarget(row)}
                    >
                      Hapus
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
      <LoadMore {...pages} />
      <ExamQuestionsDialog exam={viewing} onClose={() => setViewing(null)} onChanged={reload} />
      <AdminFormDialog
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
        title="Ubah data lembar"
        description={`Milik ${editing?.ownerEmail ?? ""}. Ditolak selama sesi ujian lembar ini aktif atau terjadwal.`}
        fields={EXAM_FIELDS}
        initial={{
          title: editing?.title ?? "",
          examType: editing?.examType ?? "",
          schoolName: editing?.schoolName ?? "",
          academicYear: editing?.academicYear ?? "",
          semester: editing?.semester ?? "",
          examDate: editing?.examDate ?? "",
          instructions: editing?.instructions ?? ""
        }}
        onSubmit={(values) =>
          api.admin.updateExam(editing?.id ?? "", {
            expectedUpdatedAt: editing?.updatedAt ?? "",
            title: (values["title"] ?? "").trim(),
            examType: (values["examType"] ?? "").trim(),
            schoolName: textOrNull(values["schoolName"]),
            academicYear: textOrNull(values["academicYear"]),
            semester: textOrNull(values["semester"]),
            examDate: textOrNull(values["examDate"]),
            instructions: textOrNull(values["instructions"])
          })}
        onDone={reload}
      />
      <ConfirmDeleteDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
        title="Hapus lembar soal"
        consequence="Lembar, semua soalnya, sesi ujian, dan nilai yang terkait akan dihapus. Tindakan ini tercatat di audit."
        expected={target?.title ?? ""}
        expectedLabel="judul lembar"
        onConfirm={(typed) => api.admin.deleteExam(target?.id ?? "", typed)}
        onDone={reload}
      />
    </>
  )
}

export function ClassesPanel() {
  const [q, setQ] = useState("")
  const pages = useAdminPages((offset) => api.admin.classes(q, offset), `classes:${q}`)
  const { reload, state } = pages
  const [target, setTarget] = useState<AdminClass | null>(null)
  const [editing, setEditing] = useState<AdminClass | null>(null)
  const [rosterId, setRosterId] = useState<string | null>(null)
  const roster = state._tag === "Ready" ? state.data.find((row) => row.id === rosterId) ?? null : null
  return (
    <>
      <SearchBox onSearch={setQ} placeholder="Cari nama kelas atau email guru" />
      {renderLoad(state, (rows) => (
        <TableShell isEmpty={rows.length === 0} empty="Tidak ada kelas yang cocok.">
          <TableHeader>
            <TableRow>
              <TableHead>Kelas</TableHead>
              <TableHead>Pemilik</TableHead>
              <TableHead>Siswa</TableHead>
              <TableHead>
                <span className="sr-only">Aksi</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-medium text-text-primary">{row.name}</TableCell>
                <TableCell className="break-all text-body-sm">{row.ownerEmail}</TableCell>
                <TableCell className="text-body-sm">
                  <span className="tabular-nums">{row.studentCount}</span>
                  {row.students.length > 0 ?
                    (
                      <span className="text-text-tertiary">
                        · {row.students.slice(0, 3).map((s) => s.name).join(", ")}
                        {row.students.length > 3 ? "…" : ""}
                      </span>
                    ) :
                    null}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Siswa kelas ${row.name}`}
                      onClick={() => setRosterId(row.id)}
                    >
                      Siswa
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Ubah kelas ${row.name}`}
                      onClick={() => setEditing(row)}
                    >
                      Ubah
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      aria-label={`Hapus kelas ${row.name}`}
                      onClick={() => setTarget(row)}
                    >
                      Hapus
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
      <LoadMore {...pages} />
      <RosterDialog klass={roster} onClose={() => setRosterId(null)} onChanged={reload} />
      <AdminFormDialog
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
        title="Ubah kelas"
        description={`Milik ${editing?.ownerEmail ?? ""}.`}
        fields={[
          { name: "name", label: "Nama kelas", required: true },
          { name: "grade", label: "Jenjang kelas (1–6)", kind: "number" }
        ]}
        initial={{ name: editing?.name ?? "", grade: editing?.grade === null ? "" : String(editing?.grade ?? "") }}
        onSubmit={(values) => {
          const grade = (values["grade"] ?? "").trim()
          return api.admin.updateClass(editing?.id ?? "", {
            expectedUpdatedAt: editing?.updatedAt ?? "",
            name: (values["name"] ?? "").trim(),
            grade: grade === "" ? null : Number(grade)
          })
        }}
        onDone={reload}
      />
      <ConfirmDeleteDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
        title="Hapus kelas"
        consequence="Kelas, daftar siswa, dan sesi ujian kelas ini akan dihapus. Tindakan ini tercatat di audit."
        expected={target?.name ?? ""}
        expectedLabel="nama kelas"
        onConfirm={(typed) => api.admin.deleteClass(target?.id ?? "", typed)}
        onDone={reload}
      />
    </>
  )
}

function SubmissionsDialog({ onClose, session }: { session: AdminSession | null; onClose: () => void }) {
  const { reload, state } = useAdminData(
    () => (session === null ? Promise.resolve(Either.right([])) : api.admin.submissions(session.id)),
    `submissions:${session?.id ?? ""}`
  )
  const [correcting, setCorrecting] = useState<AdminSubmission | null>(null)
  return (
    <>
      <Dialog open={session !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogContent className="max-h-[85vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Jawaban sesi {session?.sessionCode ?? ""}</DialogTitle>
            <DialogDescription>
              {session?.examTitle ?? ""} · {session?.className ?? ""}. Koreksi nilai tidak mengubah jawaban asli siswa.
            </DialogDescription>
          </DialogHeader>
          {renderLoad(state, (rows) => (
            <TableShell isEmpty={rows.length === 0} empty="Belum ada siswa yang bergabung.">
              <TableHeader>
                <TableRow>
                  <TableHead>Siswa</TableHead>
                  <TableHead>Dikumpulkan</TableHead>
                  <TableHead className="text-right">Nilai</TableHead>
                  <TableHead>
                    <span className="sr-only">Aksi</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.studentName}</TableCell>
                    <TableCell className="text-body-sm">{formatDate(row.submittedAt)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.score === null ? "—" : `${row.score} (${row.correctCount}/${row.totalCount})`}
                      {row.gradedStatus === "manual"
                        ? <span className="ml-1 text-text-tertiary">· dikoreksi</span>
                        : null}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.resultId === null ? null : (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Koreksi nilai ${row.studentName}`}
                          onClick={() => setCorrecting(row)}
                        >
                          Koreksi
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </TableShell>
          ))}
        </DialogContent>
      </Dialog>
      <AdminFormDialog
        open={correcting !== null}
        onOpenChange={(open) => (open ? undefined : setCorrecting(null))}
        title={`Koreksi nilai ${correctingName(correcting)}`}
        description="Jawaban asli siswa tidak berubah. Nilai lama, alasan, dan siapa yang mengoreksi tercatat di audit."
        fields={[
          { name: "score", label: "Nilai baru", kind: "number", required: true, hint: "0 sampai 100" },
          { name: "reason", label: "Alasan koreksi", kind: "textarea", required: true, hint: "Minimal 5 karakter" }
        ]}
        initial={{ score: correcting?.score === null ? "" : String(correcting?.score ?? ""), reason: "" }}
        submitLabel="Simpan koreksi"
        onSubmit={(values) =>
          api.admin.correctGrade(correcting?.resultId ?? "", {
            expectedUpdatedAt: correcting?.resultUpdatedAt ?? "",
            score: Number(values["score"] ?? ""),
            reason: (values["reason"] ?? "").trim()
          })}
        onDone={reload}
      />
    </>
  )
}

function correctingName(row: AdminSubmission | null): string {
  return row?.studentName ?? ""
}

export function SessionsPanel() {
  const { toast } = useToast()
  const [q, setQ] = useState("")
  const pages = useAdminPages((offset) => api.admin.sessions(q, offset), `sessions:${q}`)
  const { reload, state } = pages
  const [viewing, setViewing] = useState<AdminSession | null>(null)
  const [rescheduling, setRescheduling] = useState<AdminSession | null>(null)

  const close = async (session: AdminSession) => {
    const result = await api.admin.closeSession(session.id)
    if (Either.isLeft(result)) {
      toast({ variant: "error", title: clientErrorMessage(result.left) })
      return
    }
    toast({ variant: "success", title: `Sesi ${session.sessionCode} ditutup` })
    reload()
  }

  return (
    <>
      <SearchBox onSearch={setQ} placeholder="Cari kode sesi, lembar, atau email guru" />
      {renderLoad(state, (rows) => (
        <TableShell isEmpty={rows.length === 0} empty="Belum ada sesi ujian.">
          <TableHeader>
            <TableRow>
              <TableHead>Sesi</TableHead>
              <TableHead>Pemilik</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Terkumpul</TableHead>
              <TableHead>
                <span className="sr-only">Aksi</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <div className="font-mono font-medium text-text-primary">{row.sessionCode}</div>
                  <div className="text-body-sm text-text-tertiary">{row.examTitle} · {row.className}</div>
                </TableCell>
                <TableCell className="break-all text-body-sm">{row.ownerEmail}</TableCell>
                <TableCell>
                  <Badge variant={row.status === "closed" ? "secondary" : "success"}>
                    {row.status === "closed" ? "Ditutup" : row.status === "open" ? "Dibuka" : "Terjadwal"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.submittedCount}/{row.participantCount}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setViewing(row)}>Nilai</Button>
                    {row.status === "scheduled" && new Date(row.opensAt).getTime() > Date.now() ?
                      (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Jadwal ulang ${row.sessionCode}`}
                          onClick={() => setRescheduling(row)}
                        >
                          Jadwal ulang
                        </Button>
                      ) :
                      null}
                    {row.status === "closed" ?
                      null :
                      <Button size="sm" variant="ghost" onClick={() => void close(row)}>Tutup</Button>}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
      <LoadMore {...pages} />
      <SubmissionsDialog session={viewing} onClose={() => setViewing(null)} />
      <AdminFormDialog
        open={rescheduling !== null}
        onOpenChange={(open) => (open ? undefined : setRescheduling(null))}
        title={`Jadwal ulang sesi ${rescheduling?.sessionCode ?? ""}`}
        description="Hanya untuk sesi yang belum dibuka. Waktu tutup harus setelah waktu buka."
        fields={[
          { name: "opensAt", label: "Dibuka", kind: "datetime-local", required: true },
          { name: "closesAt", label: "Ditutup", kind: "datetime-local", required: true }
        ]}
        initial={{
          opensAt: rescheduling === null ? "" : toLocalInput(rescheduling.opensAt),
          closesAt: rescheduling === null ? "" : toLocalInput(rescheduling.closesAt)
        }}
        onSubmit={(values) =>
          api.admin.rescheduleSession(rescheduling?.id ?? "", {
            expectedUpdatedAt: rescheduling?.updatedAt ?? "",
            opensAt: fromLocalInput(values["opensAt"]),
            closesAt: fromLocalInput(values["closesAt"])
          })}
        onDone={reload}
      />
    </>
  )
}

export function MaterialsPanel() {
  const [q, setQ] = useState("")
  const pages = useAdminPages((offset) => api.admin.materials(q, offset), `materials:${q}`)
  const { reload, state } = pages
  const [target, setTarget] = useState<AdminMaterial | null>(null)
  return (
    <>
      <SearchBox onSearch={setQ} placeholder="Cari nama file atau email guru" />
      {renderLoad(state, (rows) => (
        <TableShell isEmpty={rows.length === 0} empty="Belum ada materi PDF yang diunggah.">
          <TableHeader>
            <TableRow>
              <TableHead>File</TableHead>
              <TableHead>Pemilik</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Diunggah</TableHead>
              <TableHead>
                <span className="sr-only">Aksi</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="break-all font-medium text-text-primary">{row.fileName}</TableCell>
                <TableCell className="break-all text-body-sm">{row.ownerEmail}</TableCell>
                <TableCell className="text-body-sm">{row.deleted ? "Dihapus" : row.status}</TableCell>
                <TableCell className="text-body-sm">{formatDate(row.uploadedAt)}</TableCell>
                <TableCell className="text-right">
                  {row.deleted ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      aria-label={`Hapus materi ${row.fileName}`}
                      onClick={() => setTarget(row)}
                    >
                      Hapus
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
      <LoadMore {...pages} />
      <ConfirmDeleteDialog
        open={target !== null}
        onOpenChange={(open) => (open ? undefined : setTarget(null))}
        title="Hapus materi PDF"
        consequence="File PDF dihapus dari penyimpanan. Catatannya tetap ada sehingga lembar yang memakai materi ini tidak rusak. Tindakan ini tercatat di audit."
        expected={target?.fileName ?? ""}
        expectedLabel="nama file"
        onConfirm={(typed) => api.admin.deleteMaterial(target?.id ?? "", typed)}
        onDone={reload}
      />
    </>
  )
}

export function TemplatesPanel() {
  const [q, setQ] = useState("")
  const pages = useAdminPages((offset) => api.admin.templates(q, offset), `templates:${q}`)
  const { reload, state } = pages
  const [editing, setEditing] = useState<AdminTemplate | null>(null)
  const [target, setTarget] = useState<AdminTemplate | null>(null)
  return (
    <>
      <SearchBox onSearch={setQ} placeholder="Cari nama template atau email guru" />
      {renderLoad(state, (rows) => (
        <TableShell isEmpty={rows.length === 0} empty="Belum ada template.">
          <TableHeader>
            <TableRow>
              <TableHead>Template</TableHead>
              <TableHead>Pemilik</TableHead>
              <TableHead className="text-right">Dipakai</TableHead>
              <TableHead>
                <span className="sr-only">Aksi</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="min-w-[200px]">
                  <div className="font-medium text-text-primary">{row.name}</div>
                  <div className="text-body-sm text-text-tertiary">{row.description ?? "Tanpa deskripsi"}</div>
                </TableCell>
                <TableCell className="break-all text-body-sm">{row.ownerEmail}</TableCell>
                <TableCell className="text-right tabular-nums">{row.usageCount}×</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Ubah template ${row.name}`}
                      onClick={() => setEditing(row)}
                    >
                      Ubah
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      aria-label={`Hapus template ${row.name}`}
                      onClick={() => setTarget(row)}
                    >
                      Hapus
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
      <LoadMore {...pages} />
      <AdminFormDialog
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
        title="Ubah template"
        description={`Milik ${editing?.ownerEmail ?? ""}. Pengaturan soal tetap dikelola guru.`}
        fields={[
          { name: "name", label: "Nama template", required: true },
          { name: "description", label: "Deskripsi", kind: "textarea" }
        ]}
        initial={{ name: editing?.name ?? "", description: editing?.description ?? "" }}
        onSubmit={(values) =>
          api.admin.updateTemplate(editing?.id ?? "", {
            expectedUpdatedAt: editing?.updatedAt ?? "",
            name: (values["name"] ?? "").trim(),
            description: textOrNull(values["description"])
          })}
        onDone={reload}
      />
      <ConfirmDeleteDialog
        open={target !== null}
        onOpenChange={(open) => (open ? undefined : setTarget(null))}
        title="Hapus template"
        consequence="Template dihapus. Lembar yang pernah dibuat dari template ini tidak berubah. Tindakan ini tercatat di audit."
        expected={target?.name ?? ""}
        expectedLabel="nama template"
        onConfirm={(typed) =>
          api.admin.deleteTemplate(target?.id ?? "", { expectedUpdatedAt: target?.updatedAt ?? "", confirm: typed })}
        onDone={reload}
      />
    </>
  )
}

const ACTION_LABELS: Record<string, string> = {
  "super_admin.bootstrap": "Super admin ditetapkan",
  "user.delete": "Akun guru dihapus",
  "exam.publish": "Lembar dipublikasikan",
  "exam.unpublish": "Lembar disembunyikan",
  "exam.delete": "Lembar dihapus",
  "class.delete": "Kelas dihapus",
  "session.close": "Sesi ditutup",
  "user.update": "Profil guru diubah",
  "exam.update": "Data lembar diubah",
  "question.update": "Soal diubah",
  "class.update": "Kelas diubah",
  "student.add": "Siswa ditambahkan",
  "student.update": "Data siswa diubah",
  "student.remove": "Siswa dihapus",
  "template.update": "Template diubah",
  "template.delete": "Template dihapus",
  "material.delete": "Materi dihapus",
  "session.reschedule": "Sesi dijadwal ulang",
  "result.correct": "Nilai dikoreksi"
}

function auditNote(detail: Record<string, unknown> | null): string | null {
  if (detail === null) return null
  const reason = detail["reason"]
  const before = detail["before"]
  const after = detail["after"]
  if (typeof reason !== "string") return null
  const score = (value: unknown) =>
    typeof value === "object" && value !== null && "score" in value ? String(value.score) : "?"
  return `${score(before)} → ${score(after)} · ${reason}`
}

export function AuditPanel() {
  const pages = useAdminPages((offset) => api.admin.audit(offset), "audit")
  return (
    <>
      {renderLoad(
        pages.state,
        (rows) => (
          <TableShell isEmpty={rows.length === 0} empty="Belum ada tindakan admin yang tercatat.">
            <TableHeader>
              <TableRow>
                <TableHead>Waktu</TableHead>
                <TableHead>Tindakan</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Oleh</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap text-body-sm">{formatDate(row.createdAt)}</TableCell>
                  <TableCell>
                    <div>{ACTION_LABELS[row.action] ?? row.action}</div>
                    {auditNote(row.detail) === null ?
                      null :
                      <div className="text-body-sm text-text-tertiary">{auditNote(row.detail)}</div>}
                  </TableCell>
                  <TableCell className="break-all text-body-sm">{row.targetLabel}</TableCell>
                  <TableCell className="break-all text-body-sm">{row.actorEmail ?? "Akun dihapus"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableShell>
        )
      )}
      <LoadMore {...pages} />
    </>
  )
}
