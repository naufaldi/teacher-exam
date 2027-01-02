import type { AdminExam, AdminSession, AdminSubmission, Question } from "@teacher-exam/shared"
import { Badge } from "@teacher-exam/ui"
import { type ReactNode, useState } from "react"
import { api } from "../../lib/api"
import { AdminDialog } from "./admin-dialog"
import { AdminFormDialog, textOrNull } from "./admin-form-dialog"
import { AdminPanel, AdminTable, type Column, RowActionButton } from "./admin-table"
import { QuestionEditDialog } from "./question-edit-dialog"
import { RosterDialog } from "./roster-dialog"
import { renderLoad, useAdminData } from "./use-admin-data"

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

const OWNER: Column<{ ownerEmail: string }> = {
  head: "Pemilik",
  className: "break-all text-body-sm",
  cell: (row) => row.ownerEmail
}

function Titled({ children, mono = false, title }: { title: string; children: ReactNode; mono?: boolean }) {
  return (
    <>
      <div className={`${mono ? "font-mono " : ""}font-medium text-text-primary`}>{title}</div>
      <div className="text-body-sm text-text-tertiary">{children}</div>
    </>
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
  return (
    <AdminPanel
      load={api.admin.users}
      search="Cari nama atau email guru"
      empty="Tidak ada akun yang cocok."
      columns={[
        {
          head: "Akun",
          className: "min-w-[200px]",
          cell: (row) => (
            <>
              <div className="font-medium text-text-primary">{row.name}</div>
              <div className="break-all text-body-sm text-text-tertiary">{row.email}</div>
            </>
          )
        },
        {
          head: "Peran",
          cell: (row) =>
            row.role === "super_admin" ?
              <Badge variant="warning">Super admin</Badge> :
              <Badge variant="secondary">Guru</Badge>
        },
        { head: "Masuk lewat", className: "text-body-sm", cell: (row) => row.providers.join(", ") || "—" },
        { head: "Lembar", numeric: true, cell: (row) => row.examCount },
        { head: "Kelas", numeric: true, cell: (row) => row.classCount },
        { head: "Terakhir masuk", className: "text-body-sm", cell: (row) => formatDate(row.lastLoginAt) }
      ]}
      noun={(row) => row.email}
      canManage={(row) => row.role === "teacher" && row.id !== currentUserId}
      edit={{
        title: "Ubah profil guru",
        description: (row) => `Email ${row.email}, peran, dan cara masuk tidak bisa diubah dari sini.`,
        fields: [
          { name: "name", label: "Nama", required: true },
          { name: "school", label: "Sekolah" },
          { name: "schoolAddress", label: "Alamat sekolah", kind: "textarea" }
        ],
        onSubmit: (row, values) =>
          api.admin.updateUser(row.id, {
            expectedUpdatedAt: row.updatedAt,
            name: values.name.trim(),
            school: textOrNull(values.school),
            schoolAddress: textOrNull(values.schoolAddress)
          })
      }}
      remove={{
        title: "Hapus akun guru",
        consequence: (row) =>
          `Akun ${row.name} beserta semua lembar, kelas, sesi, dan nilai miliknya akan dihapus. Tindakan ini tercatat di audit dan tidak bisa dibatalkan.`,
        expected: (row) => row.email,
        expectedLabel: "email",
        onConfirm: (row, typed) => api.admin.deleteUser(row.id, typed)
      }}
    />
  )
}

const LOCK_NOTES = {
  active_session: "Sesi ujian lembar ini sedang aktif atau terjadwal, jadi soal tidak bisa diubah sekarang.",
  attempts: "Sudah ada jawaban siswa untuk lembar ini, jadi soal dikunci agar nilai yang tercatat tetap sah."
} as const

const DETAIL_DIALOG = "max-h-[85vh] overflow-y-auto sm:max-w-2xl"

function ExamQuestionsDialog(
  { exam, onChanged, onClose }: { exam: AdminExam | null; onClose: () => void; onChanged: () => void }
) {
  const { reload, state } = useAdminData(exam === null ? null : () => api.admin.exam(exam.id), exam?.id ?? "")
  const [editing, setEditing] = useState<{ question: Question; examVersion: string } | null>(null)
  return (
    <>
      <AdminDialog
        open={exam !== null}
        onClose={onClose}
        title={exam?.title ?? ""}
        description={`Milik ${exam?.ownerEmail ?? ""}. Perubahan soal tercatat di audit.`}
        className={DETAIL_DIALOG}
      >
        {renderLoad(state, (detail) =>
          detail.questions.length === 0 ?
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
                          <RowActionButton
                            ariaLabel={`Ubah soal ${q.number}`}
                            onClick={() => setEditing({ question: q, examVersion: detail.exam.updatedAt })}
                          >
                            Ubah
                          </RowActionButton>
                        ) :
                        null}
                    </li>
                  ))}
                </ol>
              </>
            ))}
      </AdminDialog>
      <QuestionEditDialog
        question={editing?.question ?? null}
        examVersion={editing?.examVersion ?? ""}
        onClose={() => setEditing(null)}
        onDone={() => {
          reload()
          onChanged()
        }}
      />
    </>
  )
}

export function ExamsPanel() {
  const [viewing, setViewing] = useState<AdminExam | null>(null)
  return (
    <AdminPanel
      load={api.admin.exams}
      search="Cari judul lembar atau email guru"
      empty="Tidak ada lembar yang cocok."
      columns={[
        {
          head: "Lembar",
          cell: (row) => <Titled title={row.title}>Kelas {row.grade} · {formatDate(row.createdAt)}</Titled>
        },
        OWNER,
        {
          head: "Status",
          cell: (row) => (
            <div className="flex flex-wrap gap-1">
              <Badge variant={row.status === "final" ? "success" : "secondary"}>
                {row.status === "final" ? "Final" : "Draft"}
              </Badge>
              {row.isPublic ? <Badge variant="info">Publik</Badge> : null}
            </div>
          )
        },
        { head: "Soal", numeric: true, cell: (row) => row.questionCount }
      ]}
      noun={(row) => `lembar ${row.title}`}
      before={(row) => <RowActionButton onClick={() => setViewing(row)}>Soal</RowActionButton>}
      after={(row, panel) =>
        row.inBank ?
          (
            <RowActionButton
              onClick={() =>
                panel.act(
                  () => api.admin.setExamVisibility(row.id, !row.isPublic),
                  row.isPublic ? "Lembar disembunyikan dari bank publik" : "Lembar dipublikasikan"
                )}
            >
              {row.isPublic ? "Sembunyikan" : "Publikasikan"}
            </RowActionButton>
          ) :
          null}
      edit={{
        title: "Ubah data lembar",
        description: (row) => `Milik ${row.ownerEmail}. Ditolak selama sesi ujian lembar ini aktif atau terjadwal.`,
        fields: [
          { name: "title", label: "Judul lembar", required: true },
          { name: "examType", label: "Jenis ujian", required: true },
          { name: "schoolName", label: "Nama sekolah" },
          { name: "academicYear", label: "Tahun ajaran" },
          { name: "semester", label: "Semester" },
          { name: "examDate", label: "Tanggal ujian" },
          { name: "instructions", label: "Petunjuk", kind: "textarea" }
        ],
        onSubmit: (row, values) =>
          api.admin.updateExam(row.id, {
            expectedUpdatedAt: row.updatedAt,
            title: values.title.trim(),
            examType: values.examType.trim(),
            schoolName: textOrNull(values.schoolName),
            academicYear: textOrNull(values.academicYear),
            semester: textOrNull(values.semester),
            examDate: textOrNull(values.examDate),
            instructions: textOrNull(values.instructions)
          })
      }}
      remove={{
        title: "Hapus lembar soal",
        consequence:
          "Lembar, semua soalnya, sesi ujian, dan nilai yang terkait akan dihapus. Tindakan ini tercatat di audit.",
        expected: (row) => row.title,
        expectedLabel: "judul lembar",
        onConfirm: (row, typed) => api.admin.deleteExam(row.id, typed)
      }}
    >
      {({ reload }) => <ExamQuestionsDialog exam={viewing} onClose={() => setViewing(null)} onChanged={reload} />}
    </AdminPanel>
  )
}

export function ClassesPanel() {
  const [rosterId, setRosterId] = useState<string | null>(null)
  return (
    <AdminPanel
      load={api.admin.classes}
      search="Cari nama kelas atau email guru"
      empty="Tidak ada kelas yang cocok."
      columns={[
        { head: "Kelas", className: "font-medium text-text-primary", cell: (row) => row.name },
        OWNER,
        {
          head: "Siswa",
          className: "text-body-sm",
          cell: (row) => (
            <>
              <span className="tabular-nums">{row.studentCount}</span>
              {row.students.length > 0 ?
                (
                  <span className="text-text-tertiary">
                    · {row.students.slice(0, 3).map((s) => s.name).join(", ")}
                    {row.students.length > 3 ? "…" : ""}
                  </span>
                ) :
                null}
            </>
          )
        }
      ]}
      noun={(row) => `kelas ${row.name}`}
      before={(row) => (
        <RowActionButton ariaLabel={`Siswa kelas ${row.name}`} onClick={() => setRosterId(row.id)}>
          Siswa
        </RowActionButton>
      )}
      edit={{
        title: "Ubah kelas",
        description: (row) => `Milik ${row.ownerEmail}.`,
        fields: [
          { name: "name", label: "Nama kelas", required: true },
          { name: "grade", label: "Jenjang kelas (1–6)", kind: "number" }
        ],
        onSubmit: (row, values) => {
          const grade = values.grade.trim()
          return api.admin.updateClass(row.id, {
            expectedUpdatedAt: row.updatedAt,
            name: values.name.trim(),
            grade: grade === "" ? null : Number(grade)
          })
        }
      }}
      remove={{
        title: "Hapus kelas",
        consequence: "Kelas, daftar siswa, dan sesi ujian kelas ini akan dihapus. Tindakan ini tercatat di audit.",
        expected: (row) => row.name,
        expectedLabel: "nama kelas",
        onConfirm: (row, typed) => api.admin.deleteClass(row.id, typed)
      }}
    >
      {({ reload, rows }) => (
        <RosterDialog
          klass={rows.find((row) => row.id === rosterId) ?? null}
          onClose={() => setRosterId(null)}
          onChanged={reload}
        />
      )}
    </AdminPanel>
  )
}

function SubmissionsDialog({ onClose, session }: { session: AdminSession | null; onClose: () => void }) {
  const { reload, state } = useAdminData(
    session === null ? null : () => api.admin.submissions(session.id),
    session?.id ?? ""
  )
  const [correcting, setCorrecting] = useState<AdminSubmission | null>(null)
  return (
    <>
      <AdminDialog
        open={session !== null}
        onClose={onClose}
        title={`Jawaban sesi ${session?.sessionCode ?? ""}`}
        description={`${session?.examTitle ?? ""} · ${
          session?.className ?? ""
        }. Koreksi nilai tidak mengubah jawaban asli siswa.`}
        className={DETAIL_DIALOG}
      >
        {renderLoad(state, (rows) => (
          <AdminTable
            rows={rows}
            empty="Belum ada siswa yang bergabung."
            columns={[
              { head: "Siswa", cell: (row) => row.studentName },
              { head: "Dikumpulkan", className: "text-body-sm", cell: (row) => formatDate(row.submittedAt) },
              {
                head: "Nilai",
                numeric: true,
                cell: (row) => (
                  <>
                    {row.score === null ? "—" : `${row.score} (${row.correctCount}/${row.totalCount})`}
                    {row.gradedStatus === "manual" ?
                      <span className="ml-1 text-text-tertiary">· dikoreksi</span> :
                      null}
                  </>
                )
              }
            ]}
            actions={(row) =>
              row.resultId === null ?
                null :
                (
                  <RowActionButton ariaLabel={`Koreksi nilai ${row.studentName}`} onClick={() => setCorrecting(row)}>
                    Koreksi
                  </RowActionButton>
                )}
          />
        ))}
      </AdminDialog>
      <AdminFormDialog
        target={correcting}
        onClose={() => setCorrecting(null)}
        title={(row) => `Koreksi nilai ${row.studentName}`}
        description="Jawaban asli siswa tidak berubah. Nilai lama, alasan, dan siapa yang mengoreksi tercatat di audit."
        fields={[
          { name: "score", label: "Nilai baru", kind: "number", required: true, hint: "0 sampai 100" },
          { name: "reason", label: "Alasan koreksi", kind: "textarea", required: true, hint: "Minimal 5 karakter" }
        ]}
        submitLabel="Simpan koreksi"
        onSubmit={(row, values) =>
          api.admin.correctGrade(row.resultId ?? "", {
            expectedUpdatedAt: row.resultUpdatedAt ?? "",
            score: Number(values.score),
            reason: values.reason.trim()
          })}
        onDone={reload}
      />
    </>
  )
}

export function SessionsPanel() {
  const [viewing, setViewing] = useState<AdminSession | null>(null)
  return (
    <AdminPanel
      load={api.admin.sessions}
      search="Cari kode sesi, lembar, atau email guru"
      empty="Belum ada sesi ujian."
      columns={[
        {
          head: "Sesi",
          cell: (row) => <Titled mono title={row.sessionCode}>{row.examTitle} · {row.className}</Titled>
        },
        OWNER,
        {
          head: "Status",
          cell: (row) => (
            <Badge variant={row.status === "closed" ? "secondary" : "success"}>
              {row.status === "closed" ? "Ditutup" : row.status === "open" ? "Dibuka" : "Terjadwal"}
            </Badge>
          )
        },
        { head: "Terkumpul", numeric: true, cell: (row) => `${row.submittedCount}/${row.participantCount}` }
      ]}
      before={(row, panel) => (
        <>
          <RowActionButton onClick={() => setViewing(row)}>Nilai</RowActionButton>
          {row.status === "scheduled" && new Date(row.opensAt).getTime() > Date.now() ?
            (
              <RowActionButton ariaLabel={`Jadwal ulang ${row.sessionCode}`} onClick={() => panel.edit(row)}>
                Jadwal ulang
              </RowActionButton>
            ) :
            null}
          {row.status === "closed" ?
            null :
            (
              <RowActionButton
                onClick={() => panel.act(() => api.admin.closeSession(row.id), `Sesi ${row.sessionCode} ditutup`)}
              >
                Tutup
              </RowActionButton>
            )}
        </>
      )}
      edit={{
        custom: true,
        title: (row) => `Jadwal ulang sesi ${row.sessionCode}`,
        description: "Hanya untuk sesi yang belum dibuka. Waktu tutup harus setelah waktu buka.",
        fields: [
          { name: "opensAt", label: "Dibuka", kind: "datetime-local", required: true },
          { name: "closesAt", label: "Ditutup", kind: "datetime-local", required: true }
        ],
        initial: (row) => ({ opensAt: toLocalInput(row.opensAt), closesAt: toLocalInput(row.closesAt) }),
        onSubmit: (row, values) =>
          api.admin.rescheduleSession(row.id, {
            expectedUpdatedAt: row.updatedAt,
            opensAt: fromLocalInput(values.opensAt),
            closesAt: fromLocalInput(values.closesAt)
          })
      }}
    >
      {() => <SubmissionsDialog session={viewing} onClose={() => setViewing(null)} />}
    </AdminPanel>
  )
}

export function MaterialsPanel() {
  return (
    <AdminPanel
      load={api.admin.materials}
      search="Cari nama file atau email guru"
      empty="Belum ada materi PDF yang diunggah."
      columns={[
        { head: "File", className: "break-all font-medium text-text-primary", cell: (row) => row.fileName },
        OWNER,
        { head: "Status", className: "text-body-sm", cell: (row) => (row.deleted ? "Dihapus" : row.status) },
        { head: "Diunggah", className: "text-body-sm", cell: (row) => formatDate(row.uploadedAt) }
      ]}
      noun={(row) => `materi ${row.fileName}`}
      canManage={(row) => !row.deleted}
      remove={{
        title: "Hapus materi PDF",
        consequence:
          "File PDF dihapus dari penyimpanan. Catatannya tetap ada sehingga lembar yang memakai materi ini tidak rusak. Tindakan ini tercatat di audit.",
        expected: (row) => row.fileName,
        expectedLabel: "nama file",
        onConfirm: (row, typed) => api.admin.deleteMaterial(row.id, typed)
      }}
    />
  )
}

export function TemplatesPanel() {
  return (
    <AdminPanel
      load={api.admin.templates}
      search="Cari nama template atau email guru"
      empty="Belum ada template."
      columns={[
        {
          head: "Template",
          className: "min-w-[200px]",
          cell: (row) => <Titled title={row.name}>{row.description ?? "Tanpa deskripsi"}</Titled>
        },
        OWNER,
        { head: "Dipakai", numeric: true, cell: (row) => `${row.usageCount}×` }
      ]}
      noun={(row) => `template ${row.name}`}
      edit={{
        title: "Ubah template",
        description: (row) => `Milik ${row.ownerEmail}. Pengaturan soal tetap dikelola guru.`,
        fields: [
          { name: "name", label: "Nama template", required: true },
          { name: "description", label: "Deskripsi", kind: "textarea" }
        ],
        onSubmit: (row, values) =>
          api.admin.updateTemplate(row.id, {
            expectedUpdatedAt: row.updatedAt,
            name: values.name.trim(),
            description: textOrNull(values.description)
          })
      }}
      remove={{
        title: "Hapus template",
        consequence:
          "Template dihapus. Lembar yang pernah dibuat dari template ini tidak berubah. Tindakan ini tercatat di audit.",
        expected: (row) => row.name,
        expectedLabel: "nama template",
        onConfirm: (row, typed) =>
          api.admin.deleteTemplate(row.id, { expectedUpdatedAt: row.updatedAt, confirm: typed })
      }}
    />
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
  return (
    <AdminPanel
      load={(_, offset) => api.admin.audit(offset)}
      empty="Belum ada tindakan admin yang tercatat."
      columns={[
        { head: "Waktu", className: "whitespace-nowrap text-body-sm", cell: (row) => formatDate(row.createdAt) },
        {
          head: "Tindakan",
          cell: (row) => {
            const note = auditNote(row.detail)
            return (
              <>
                <div>{ACTION_LABELS[row.action] ?? row.action}</div>
                {note === null ? null : <div className="text-body-sm text-text-tertiary">{note}</div>}
              </>
            )
          }
        },
        { head: "Target", className: "break-all text-body-sm", cell: (row) => row.targetLabel },
        { head: "Oleh", className: "break-all text-body-sm", cell: (row) => row.actorEmail ?? "Akun dihapus" }
      ]}
    />
  )
}
