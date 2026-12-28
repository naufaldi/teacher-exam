import { ToastProvider } from "@teacher-exam/ui"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Either } from "effect"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiClientError } from "../../lib/api-errors"
import { Route } from "../_auth.admin"

const { admin } = vi.hoisted(() => ({
  admin: {
    overview: vi.fn(),
    users: vi.fn(),
    updateUser: vi.fn(),
    deleteUser: vi.fn(),
    exams: vi.fn(),
    exam: vi.fn(),
    updateExam: vi.fn(),
    updateQuestion: vi.fn(),
    setExamVisibility: vi.fn(),
    deleteExam: vi.fn(),
    classes: vi.fn(),
    updateClass: vi.fn(),
    addStudent: vi.fn(),
    updateStudent: vi.fn(),
    removeStudent: vi.fn(),
    deleteClass: vi.fn(),
    sessions: vi.fn(),
    rescheduleSession: vi.fn(),
    closeSession: vi.fn(),
    submissions: vi.fn(),
    correctGrade: vi.fn(),
    materials: vi.fn(),
    deleteMaterial: vi.fn(),
    templates: vi.fn(),
    updateTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
    audit: vi.fn()
  }
}))

vi.mock("../../lib/api", () => ({ api: { admin } }))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useRouteContext: () => ({ user: { id: "owner", role: "super_admin" } })
  }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>
}))

const V1 = "2026-12-01T00:00:00.000Z"
const page = (items: ReadonlyArray<unknown>, nextOffset: number | null = null) => Either.right({ items, nextOffset })

const teacher = {
  id: "guru-1",
  name: "Guru Satu",
  email: "guru1@synthetic.test",
  role: "teacher",
  school: "SD Lama",
  schoolAddress: null,
  emailVerified: true,
  providers: ["credential"],
  examCount: 1,
  classCount: 1,
  lastLoginAt: null,
  createdAt: V1,
  updatedAt: V1
}

const exam = (id: string, title: string) => ({
  id,
  title,
  ownerId: "guru-1",
  ownerEmail: "guru1@synthetic.test",
  subject: "ipas",
  grade: 5,
  status: "final",
  isPublic: false,
  inBank: false,
  questionCount: 1,
  instructions: null,
  schoolName: null,
  academicYear: null,
  examType: "TKA",
  examDate: null,
  semester: null,
  createdAt: V1,
  updatedAt: V1
})

const session = {
  id: "ses-1",
  sessionCode: "UTS5A1",
  examId: "exam-1",
  examTitle: "UTS IPAS",
  ownerEmail: "guru1@synthetic.test",
  className: "5A",
  status: "closed",
  opensAt: V1,
  closesAt: V1,
  participantCount: 1,
  submittedCount: 1,
  updatedAt: V1
}

const submission = {
  id: "ss-1",
  resultId: "res-1",
  resultUpdatedAt: V1,
  studentName: "Budi",
  submittedAt: V1,
  score: 33,
  correctCount: 1,
  totalCount: 3,
  gradedStatus: "auto"
}

const material = {
  id: "pdf-1",
  fileName: "materi-sintetis.pdf",
  ownerEmail: "guru1@synthetic.test",
  fileSize: 12345,
  status: "ready",
  pageCount: 3,
  uploadedAt: V1,
  deleted: false
}

const klass = {
  id: "cls-1",
  name: "5A",
  ownerId: "guru-1",
  ownerEmail: "guru1@synthetic.test",
  grade: 5,
  studentCount: 2,
  students: [
    { id: "stu-1", name: "Budi", identifier: null, hasSubmissions: true },
    { id: "stu-2", name: "Sari", identifier: null, hasSubmissions: false }
  ],
  createdAt: V1,
  updatedAt: V1
}

function renderAdmin() {
  const Component = (Route as unknown as { options: { component: () => ReactNode } }).options.component
  return render(
    <ToastProvider>
      <Component />
    </ToastProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  admin.overview.mockResolvedValue(
    Either.right({
      teachers: 1,
      exams: 1,
      publicSheets: 0,
      questions: 1,
      classes: 1,
      students: 2,
      templates: 0,
      sessions: 1,
      submissions: 1,
      materials: 0
    })
  )
  admin.users.mockResolvedValue(page([teacher]))
  admin.sessions.mockResolvedValue(page([session]))
  admin.submissions.mockResolvedValue(Either.right([submission]))
  admin.classes.mockResolvedValue(page([klass]))
  for (const fn of [admin.updateUser, admin.correctGrade, admin.removeStudent, admin.addStudent]) {
    fn.mockResolvedValue(Either.right(undefined))
  }
})

describe("/admin management", () => {
  it("edits a teacher profile against the version the admin saw", async () => {
    const user = userEvent.setup()
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Guru" }))
    await user.click(await screen.findByRole("button", { name: /ubah guru1@synthetic.test/i }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).queryByLabelText(/email/i)).toBeNull()
    const school = within(dialog).getByLabelText("Sekolah")
    await user.clear(school)
    await user.type(school, "SD Baru")
    await user.click(within(dialog).getByRole("button", { name: /simpan/i }))

    await waitFor(() =>
      expect(admin.updateUser).toHaveBeenCalledWith("guru-1", {
        expectedUpdatedAt: V1,
        name: "Guru Satu",
        school: "SD Baru",
        schoolAddress: null
      })
    )
  })

  it("shows the server's conflict message when someone changed the record first", async () => {
    const user = userEvent.setup()
    admin.updateUser.mockResolvedValue(
      Either.left(new ApiClientError({ message: "Data sudah berubah sejak dibuka.", status: 409, code: "CONFLICT" }))
    )
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Guru" }))
    await user.click(await screen.findByRole("button", { name: /ubah guru1@synthetic.test/i }))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: /simpan/i }))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Data sudah berubah sejak dibuka.")
  })

  it("loads exams past the first 200 with Muat lagi", async () => {
    const user = userEvent.setup()
    admin.exams.mockImplementation((_q: string, offset?: number) =>
      Promise.resolve(
        offset === 200 ? page([exam("exam-201", "Lembar ke-201")]) : page([exam("exam-1", "Lembar 1")], 200)
      )
    )
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Lembar" }))
    expect(await screen.findByText("Lembar 1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /muat lagi/i }))

    expect(await screen.findByText("Lembar ke-201")).toBeInTheDocument()
    expect(screen.getByText("Lembar 1")).toBeInTheDocument()
    expect(admin.exams).toHaveBeenLastCalledWith("", 200)
    expect(screen.queryByRole("button", { name: /muat lagi/i })).toBeNull()
  })

  it("corrects a grade only with a reason", async () => {
    const user = userEvent.setup()
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Sesi" }))
    await user.click(await screen.findByRole("button", { name: "Nilai" }))
    await user.click(await screen.findByRole("button", { name: /koreksi nilai budi/i }))
    const dialog = (await screen.findAllByRole("dialog")).at(-1)!
    const save = within(dialog).getByRole("button", { name: /simpan/i })
    const score = within(dialog).getByLabelText("Nilai baru")
    await user.clear(score)
    await user.type(score, "67")
    expect(save).toBeDisabled()
    await user.type(within(dialog).getByLabelText("Alasan koreksi"), "Kunci nomor 2 salah")
    await user.click(save)

    await waitFor(() =>
      expect(admin.correctGrade).toHaveBeenCalledWith("res-1", {
        expectedUpdatedAt: V1,
        score: 67,
        reason: "Kunci nomor 2 salah"
      })
    )
  })

  it("keeps students with recorded answers and adds new ones to the roster", async () => {
    const user = userEvent.setup()
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Kelas" }))
    await user.click(await screen.findByRole("button", { name: /siswa kelas 5a/i }))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByRole("button", { name: /hapus budi/i })).toBeDisabled()
    expect(within(dialog).getByText(/ada jawaban/i)).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /hapus sari/i })).toBeEnabled()

    await user.type(within(dialog).getByLabelText("Nama siswa baru"), "Tono")
    await user.click(within(dialog).getByRole("button", { name: /tambah/i }))

    await waitFor(() =>
      expect(admin.addStudent).toHaveBeenCalledWith("cls-1", { expectedUpdatedAt: V1, name: "Tono", identifier: null })
    )
  })

  it("keeps a roster from a later page open and refreshed after adding a student", async () => {
    const user = userEvent.setup()
    const later = { ...klass, id: "cls-201", name: "6B", students: [] as typeof klass.students, studentCount: 0 }
    let added = false
    admin.classes.mockImplementation((_q: string, offset?: number) =>
      Promise.resolve(
        offset === 200 ?
          page([
            added ?
              {
                ...later,
                studentCount: 1,
                students: [{ id: "stu-9", name: "Tono", identifier: null, hasSubmissions: false }]
              } :
              later
          ]) :
          page([klass], 200)
      )
    )
    admin.addStudent.mockImplementation(() => {
      added = true
      return Promise.resolve(Either.right(undefined))
    })
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Kelas" }))
    await user.click(await screen.findByRole("button", { name: /muat lagi/i }))
    await user.click(await screen.findByRole("button", { name: /siswa kelas 6b/i }))
    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Nama siswa baru"), "Tono")
    await user.click(within(dialog).getByRole("button", { name: /tambah/i }))

    const reopened = await screen.findByRole("dialog")
    expect(await within(reopened).findByText("Tono")).toBeInTheDocument()
    expect(screen.getByText("5A")).toBeInTheDocument()
  })

  it("explains why questions are frozen once students answered", async () => {
    const user = userEvent.setup()
    admin.exams.mockResolvedValue(page([exam("exam-1", "UTS IPAS")]))
    admin.exam.mockResolvedValue(
      Either.right({
        exam: exam("exam-1", "UTS IPAS"),
        questions: [{
          _tag: "mcq_single",
          id: "q-1",
          examId: "exam-1",
          number: 1,
          text: "2 + 2 = ?",
          topic: null,
          difficulty: null,
          status: "accepted",
          validationStatus: null,
          validationReason: null,
          createdAt: V1,
          options: { a: "3", b: "4", c: "5", d: "6" },
          correct: "b"
        }],
        examLock: "none",
        questionLock: "attempts"
      })
    )
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Lembar" }))
    await user.click(await screen.findByRole("button", { name: "Soal" }))
    const dialog = await screen.findByRole("dialog")

    expect(await within(dialog).findByText(/sudah ada jawaban siswa/i)).toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: /ubah soal 1/i })).toBeNull()
  })

  it("cancels material deletion without removing the row", async () => {
    const user = userEvent.setup()
    admin.materials.mockResolvedValue(page([material]))
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Materi" }))
    await user.click(await screen.findByRole("button", { name: "Hapus materi materi-sintetis.pdf" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("materi-sintetis.pdf")).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Batal" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(admin.deleteMaterial).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Hapus materi materi-sintetis.pdf" })).toBeInTheDocument()
  })

  it("deletes a material only after its file name is typed and keeps the record as deleted", async () => {
    const user = userEvent.setup()
    admin.materials
      .mockResolvedValueOnce(page([material]))
      .mockResolvedValue(page([{ ...material, deleted: true }]))
    admin.deleteMaterial.mockResolvedValue(Either.right(undefined))
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Materi" }))
    await user.click(await screen.findByRole("button", { name: "Hapus materi materi-sintetis.pdf" }))
    const dialog = await screen.findByRole("dialog")
    const confirm = within(dialog).getByRole("button", { name: "Hapus permanen" })
    expect(confirm).toBeDisabled()

    await user.type(within(dialog).getByLabelText(/ketik nama file/i), "materi-lain.pdf")
    expect(confirm).toBeDisabled()
    await user.clear(within(dialog).getByLabelText(/ketik nama file/i))
    await user.type(within(dialog).getByLabelText(/ketik nama file/i), "materi-sintetis.pdf")
    expect(confirm).toBeEnabled()
    await user.click(confirm)

    await waitFor(() => expect(admin.deleteMaterial).toHaveBeenCalledWith("pdf-1", "materi-sintetis.pdf"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await screen.findByText("Dihapus")).toBeInTheDocument()
    expect(screen.getByText("materi-sintetis.pdf")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Hapus materi materi-sintetis.pdf" })).toBeNull()
  })

  it("keeps the dialog open and shows the server error when material deletion fails", async () => {
    const user = userEvent.setup()
    admin.materials.mockResolvedValue(page([material]))
    admin.deleteMaterial.mockResolvedValue(
      Either.left(new ApiClientError({ message: "material pdf-1 not found", status: 404, code: "NOT_FOUND" }))
    )
    renderAdmin()

    await user.click(await screen.findByRole("tab", { name: "Materi" }))
    await user.click(await screen.findByRole("button", { name: "Hapus materi materi-sintetis.pdf" }))
    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText(/ketik nama file/i), "materi-sintetis.pdf")
    await user.click(within(dialog).getByRole("button", { name: "Hapus permanen" }))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("material pdf-1 not found")
    expect(admin.deleteMaterial).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Batal" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("button", { name: "Hapus materi materi-sintetis.pdf" })).toBeInTheDocument()
  })
})
