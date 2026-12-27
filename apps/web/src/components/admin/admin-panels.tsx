import type { AdminClass, AdminExam, AdminSession, AdminUser } from "@teacher-exam/shared"
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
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
import { ConfirmDeleteDialog } from "./confirm-delete-dialog"
import { renderLoad, useAdminData } from "./use-admin-data"

const dateFormat = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" })

function formatDate(iso: string | null): string {
  return iso === null ? "—" : dateFormat.format(new Date(iso))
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
  const { reload, state } = useAdminData(() => api.admin.users(q), `users:${q}`)
  const [target, setTarget] = useState<AdminUser | null>(null)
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
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger-fg"
                        aria-label={`Hapus ${row.email}`}
                        onClick={() => setTarget(row)}
                      >
                        Hapus
                      </Button>
                    ) :
                    null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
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

function ExamQuestionsDialog({ exam, onClose }: { exam: AdminExam | null; onClose: () => void }) {
  const { state } = useAdminData(
    () => (exam === null ? Promise.resolve(Either.right(null)) : api.admin.exam(exam.id)),
    `exam:${exam?.id ?? ""}`
  )
  return (
    <Dialog open={exam !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[85vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{exam?.title ?? ""}</DialogTitle>
        </DialogHeader>
        {renderLoad(state, (detail) => (
          detail === null || detail.questions.length === 0 ?
            <p className="text-body-sm text-text-tertiary">Lembar ini belum punya soal.</p> :
            (
              <ol className="mt-2 flex flex-col gap-3">
                {detail.questions.map((q) => (
                  <li key={q.id} className="text-body-sm text-text-primary">
                    <span className="mr-2 font-semibold tabular-nums">{q.number}.</span>
                    {q.text}
                  </li>
                ))}
              </ol>
            )
        ))}
      </DialogContent>
    </Dialog>
  )
}

export function ExamsPanel() {
  const { toast } = useToast()
  const [q, setQ] = useState("")
  const { reload, state } = useAdminData(() => api.admin.exams(q), `exams:${q}`)
  const [target, setTarget] = useState<AdminExam | null>(null)
  const [viewing, setViewing] = useState<AdminExam | null>(null)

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
      <ExamQuestionsDialog exam={viewing} onClose={() => setViewing(null)} />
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
  const { reload, state } = useAdminData(() => api.admin.classes(q), `classes:${q}`)
  const [target, setTarget] = useState<AdminClass | null>(null)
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
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger-fg"
                    aria-label={`Hapus kelas ${row.name}`}
                    onClick={() => setTarget(row)}
                  >
                    Hapus
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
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
  const { state } = useAdminData(
    () => (session === null ? Promise.resolve(Either.right([])) : api.admin.submissions(session.id)),
    `submissions:${session?.id ?? ""}`
  )
  return (
    <Dialog open={session !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[85vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Jawaban sesi {session?.sessionCode ?? ""}</DialogTitle>
        </DialogHeader>
        {renderLoad(state, (rows) => (
          <TableShell isEmpty={rows.length === 0} empty="Belum ada siswa yang bergabung.">
            <TableHeader>
              <TableRow>
                <TableHead>Siswa</TableHead>
                <TableHead>Dikumpulkan</TableHead>
                <TableHead className="text-right">Nilai</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{row.studentName}</TableCell>
                  <TableCell className="text-body-sm">{formatDate(row.submittedAt)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.score === null ? "—" : `${row.score} (${row.correctCount}/${row.totalCount})`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableShell>
        ))}
      </DialogContent>
    </Dialog>
  )
}

export function SessionsPanel() {
  const { toast } = useToast()
  const [q, setQ] = useState("")
  const { reload, state } = useAdminData(() => api.admin.sessions(q), `sessions:${q}`)
  const [viewing, setViewing] = useState<AdminSession | null>(null)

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
      <SubmissionsDialog session={viewing} onClose={() => setViewing(null)} />
    </>
  )
}

export function MaterialsPanel() {
  const [q, setQ] = useState("")
  const { state } = useAdminData(() => api.admin.materials(q), `materials:${q}`)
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
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="break-all font-medium text-text-primary">{row.fileName}</TableCell>
                <TableCell className="break-all text-body-sm">{row.ownerEmail}</TableCell>
                <TableCell className="text-body-sm">{row.deleted ? "Dihapus guru" : row.status}</TableCell>
                <TableCell className="text-body-sm">{formatDate(row.uploadedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      ))}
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
  "session.close": "Sesi ditutup"
}

export function AuditPanel() {
  const { state } = useAdminData(() => api.admin.audit(), "audit")
  return renderLoad(
    state,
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
              <TableCell>{ACTION_LABELS[row.action] ?? row.action}</TableCell>
              <TableCell className="break-all text-body-sm">{row.targetLabel}</TableCell>
              <TableCell className="break-all text-body-sm">{row.actorEmail ?? "Akun dihapus"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableShell>
    )
  )
}
