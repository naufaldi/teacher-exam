import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import {
  type ApiCall,
  apiError,
  button,
  click,
  type FakeApi,
  fill,
  renderRoute,
  sequence
} from "../../__test__/render-route.js"
import { makeMcqSingle, makeTrueFalse } from "../../test/fixtures/exam.js"
import { Route } from "../_auth.admin"

const V1 = "2026-12-01T00:00:00.000Z"
const version = { createdAt: V1, updatedAt: V1 }
const owner = { ownerId: "guru-1", ownerEmail: "guru1@synthetic.test", ...version }
const expectedUpdatedAt = V1
const page = (items: Array<unknown>, nextOffset: number | null = null) => ({ items, nextOffset })
const get = (path: string) => `GET /api/admin/${path}`
const post = (path: string) => `POST /api/admin/${path}`

const overview = {
  teachers: 2,
  exams: 3,
  publicSheets: 1,
  questions: 30,
  classes: 1,
  students: 20,
  templates: 0,
  sessions: 1,
  submissions: 5,
  materials: 0
}
const teacher = {
  id: "guru-1",
  name: "Guru Satu",
  email: "guru1@synthetic.test",
  role: "teacher",
  school: "SD Lama",
  schoolAddress: null,
  emailVerified: true,
  providers: ["google"],
  examCount: 1,
  classCount: 1,
  lastLoginAt: null,
  ...version
}
const exam = (id = "exam-1", title = "UTS IPAS") => ({
  ...owner,
  id,
  title,
  subject: "ipas",
  grade: 5,
  status: "final",
  isPublic: false,
  inBank: true,
  questionCount: 1,
  instructions: null,
  schoolName: null,
  academicYear: null,
  examType: "TKA",
  examDate: null,
  semester: null
})
const pupil = (id: string, name: string, hasSubmissions = false) => ({ id, name, identifier: null, hasSubmissions })
const klass = {
  ...owner,
  id: "cls-1",
  name: "5A",
  grade: 5,
  studentCount: 2,
  students: [pupil("stu-1", "Budi", true), pupil("stu-2", "Sari")]
}
const session = {
  id: "ses-1",
  sessionCode: "UTS5A1",
  examId: "exam-1",
  examTitle: "UTS IPAS",
  ownerEmail: owner.ownerEmail,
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
  fileName: "materi.pdf",
  ownerEmail: owner.ownerEmail,
  fileSize: 12345,
  status: "ready",
  pageCount: 3,
  uploadedAt: V1,
  deleted: false
}
const template = { ...owner, id: "tpl-1", name: "Pola", description: null, usageCount: 2 }

const render = (api: FakeApi = {}, role = "super_admin") =>
  renderRoute(Route, "/admin", {
    [get("overview")]: overview,
    [get("users")]: page([teacher]),
    [get("exams")]: page([exam()]),
    [get("classes")]: page([klass]),
    [get("sessions")]: page([session]),
    [get("sessions/ses-1/submissions")]: [submission],
    [get("materials")]: page([material]),
    [get("templates")]: page([template]),
    ...api
  }, { context: { user: { id: "owner", role } } })

async function open(tab: string, api: FakeApi = {}) {
  const view = await render(api)
  fireEvent.mouseDown(await screen.findByRole("tab", { name: tab }))
  return view
}

const topDialog = async () => (await screen.findAllByRole("dialog")).at(-1)!
async function dialogFrom(name: string | RegExp) {
  await click(name)
  return topDialog()
}
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

describe("/admin", () => {
  it("turns away an ordinary teacher without loading admin data", async () => {
    const { calls } = await render({}, "teacher")
    await screen.findByRole("heading", { name: /tidak punya akses/i })
    expect(calls).toEqual([])
  })

  it("shows counts across every teacher", async () => {
    await render()
    await screen.findByRole("heading", { level: 1, name: /panel super admin/i })
    const guru = await screen.findByText("Guru", { selector: "dt" })
    expect(guru.closest("div")).toHaveTextContent("Guru2")
  })

  it("offers no actions on super admin accounts and searches on submit", async () => {
    const { calls } = await open("Guru", { [get("users")]: page([{ ...teacher, id: "a2", role: "super_admin" }]) })
    await screen.findByText("Super admin")
    expect(screen.queryByRole("button", { name: /hapus|ubah/i })).toBeNull()
    fill("Cari nama atau email guru", "sari")
    await click("Cari")
    await waitFor(() => expect(calls.at(-1)?.query.get("q")).toBe("sari"))
  })

  it("edits a teacher against the version seen and shows conflicts", async () => {
    const update = post("users/guru-1/update")
    const { sent } = await open("Guru", {
      [update]: sequence(apiError(409, "Data sudah berubah sejak dibuka."), undefined)
    })
    const dialog = await dialogFrom("Ubah guru1@synthetic.test")
    expect(within(dialog).queryByLabelText(/email/i)).toBeNull()
    fill("Sekolah", "SD Baru", dialog)
    await click("Simpan", dialog)
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Data sudah berubah sejak dibuka.")
    await click("Simpan", dialog)
    await closed()
    expect(sent(update)[1]).toEqual({ expectedUpdatedAt, name: "Guru Satu", school: "SD Baru", schoolAddress: null })
    await waitFor(() => expect(sent(get("users"))).toHaveLength(2))
  })

  it.each([
    ["Lembar", "Ubah lembar UTS IPAS", "Judul lembar", "UAS IPAS", "exams/exam-1/update", {
      title: "UAS IPAS",
      examType: "TKA",
      schoolName: null,
      academicYear: null,
      semester: null,
      examDate: null,
      instructions: null
    }],
    ["Kelas", "Ubah kelas 5A", /Jenjang kelas/, "6", "classes/cls-1/update", { name: "5A", grade: 6 }],
    ["Template", "Ubah template Pola", "Deskripsi", "Baru", "templates/tpl-1/update", {
      name: "Pola",
      description: "Baru"
    }]
  ])("edits a %s row", async (tab, action, label, value, path, body) => {
    const { sent } = await open(tab, { [post(path)]: undefined })
    const dialog = await dialogFrom(action)
    fill(label, value, dialog)
    await click("Simpan", dialog)
    await closed()
    expect(sent(post(path))).toEqual([{ expectedUpdatedAt, ...body }])
  })

  it.each([
    ["Guru", "Hapus guru1@synthetic.test", "guru1@synthetic.test", "users/guru-1/delete", {}],
    ["Lembar", "Hapus lembar UTS IPAS", "UTS IPAS", "exams/exam-1/delete", {}],
    ["Kelas", "Hapus kelas 5A", "5A", "classes/cls-1/delete", {}],
    ["Template", "Hapus template Pola", "Pola", "templates/tpl-1/delete", { expectedUpdatedAt }]
  ])("deletes a %s row only after its name is typed", async (tab, action, confirm, path, extra) => {
    const { sent } = await open(tab, { [post(path)]: undefined })
    const dialog = await dialogFrom(action)
    expect(button("Hapus permanen", dialog)).toBeDisabled()
    fill(/ketik/i, "salah", dialog)
    expect(button("Hapus permanen", dialog)).toBeDisabled()
    fill(/ketik/i, confirm, dialog)
    await click("Hapus permanen", dialog)
    await closed()
    expect(sent(post(path))).toEqual([{ ...extra, confirm }])
  })

  it("keeps a material on cancel or failure and marks it deleted on success", async () => {
    const remove = post("materials/pdf-1/delete")
    const action = "Hapus materi materi.pdf"
    const { sent } = await open("Materi", {
      [get("materials")]: sequence(page([material]), page([{ ...material, deleted: true }])),
      [remove]: sequence(apiError(404, "material pdf-1 not found"), undefined)
    })
    let dialog = await dialogFrom(action)
    expect(within(dialog).getByText("materi.pdf")).toBeInTheDocument()
    await click("Batal", dialog)
    await closed()
    expect(sent(remove)).toEqual([])

    dialog = await dialogFrom(action)
    fill(/ketik nama file/i, "materi.pdf", dialog)
    await click("Hapus permanen", dialog)
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("material pdf-1 not found")
    await click("Batal", dialog)
    await closed()

    dialog = await dialogFrom(action)
    fill(/ketik nama file/i, "materi.pdf", dialog)
    await click("Hapus permanen", dialog)
    await closed()
    expect(sent(remove)).toEqual([{ confirm: "materi.pdf" }, { confirm: "materi.pdf" }])
    await screen.findByText("Dihapus")
    expect(screen.getByText("materi.pdf")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: action })).toBeNull()
  })

  it("loads exams past the first page", async () => {
    await open("Lembar", {
      [get("exams")]: ({ query }: ApiCall) =>
        query.get("offset") === "200" ? page([exam("exam-201", "Lembar ke-201")]) : page([exam()], 200)
    })
    await click(/muat lagi/i)
    await screen.findByText("Lembar ke-201")
    expect(screen.getByText("UTS IPAS")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /muat lagi/i })).toBeNull()
  })

  it("publishes a sheet and reports failures", async () => {
    const visibility = post("exams/exam-1/visibility")
    const { sent } = await open("Lembar", { [visibility]: sequence(apiError(409, "Sesi aktif"), exam()) })
    await click("Publikasikan")
    await screen.findByText("Sesi aktif")
    await click("Publikasikan")
    await screen.findByText("Lembar dipublikasikan")
    expect(sent(visibility)).toEqual([{ isPublic: true }, { isPublic: true }])
  })

  it("explains why questions are frozen once students answered", async () => {
    await open("Lembar", {
      [get("exams/exam-1")]: { exam: exam(), questions: [makeMcqSingle(1)], examLock: "none", questionLock: "attempts" }
    })
    const dialog = await dialogFrom("Soal")
    await within(dialog).findByText(/sudah ada jawaban siswa/i)
    expect(within(dialog).queryByRole("button", { name: /ubah soal 1/i })).toBeNull()
  })

  it("edits unlocked questions", async () => {
    const questions = [makeMcqSingle(1), makeTrueFalse(2)]
    const { sent } = await open("Lembar", {
      [get("exams/exam-1")]: { exam: exam(), questions, examLock: "none", questionLock: "none" },
      [post("questions/q-1/update")]: undefined,
      [post("questions/q-2/update")]: undefined
    })
    await click("Soal")
    let dialog = await dialogFrom("Ubah soal 1")
    fireEvent.click(within(dialog).getByLabelText("Kunci B"))
    await click("Simpan soal", dialog)
    await waitFor(() => expect(sent(get("exams/exam-1"))).toHaveLength(2))
    expect(sent(post("questions/q-1/update"))[0]).toMatchObject({ expectedUpdatedAt, changes: { correct: "b" } })
    dialog = await dialogFrom("Ubah soal 2")
    await click("Kunci pernyataan 1: Benar", dialog)
    await click("Simpan soal", dialog)
    await waitFor(() =>
      expect(sent(post("questions/q-2/update"))[0]?.changes.statements[0]).toEqual({
        text: "Pernyataan 1",
        answer: false
      })
    )
  })

  it("corrects a grade only with a reason", async () => {
    const correct = post("results/res-1/correct")
    const { sent } = await open("Sesi", { [correct]: undefined })
    await click("Nilai")
    const dialog = await dialogFrom(/koreksi nilai budi/i)
    fill("Nilai baru", "67", dialog)
    expect(button(/simpan/i, dialog)).toBeDisabled()
    fill("Alasan koreksi", "Kunci nomor 2 salah", dialog)
    await click(/simpan/i, dialog)
    await waitFor(() =>
      expect(sent(correct)).toEqual([{ expectedUpdatedAt, score: 67, reason: "Kunci nomor 2 salah" }])
    )
  })

  it("reschedules and closes an upcoming session", async () => {
    const upcoming = {
      ...session,
      status: "scheduled",
      opensAt: "2099-01-01T01:00:00.000Z",
      closesAt: "2099-01-01T02:00:00.000Z"
    }
    const reschedule = post("sessions/ses-1/reschedule")
    const { sent } = await open("Sesi", {
      [get("sessions")]: page([upcoming]),
      [reschedule]: undefined,
      [post("sessions/ses-1/close")]: undefined
    })
    const dialog = await dialogFrom("Jadwal ulang UTS5A1")
    fill("Ditutup", "2099-01-02T10:00", dialog)
    await click("Simpan", dialog)
    await closed()
    expect(sent(reschedule)).toEqual([{
      expectedUpdatedAt,
      opensAt: upcoming.opensAt,
      closesAt: new Date("2099-01-02T10:00").toISOString()
    }])
    await click("Tutup")
    await screen.findByText("Sesi UTS5A1 ditutup")
  })

  it("protects students with recorded answers while managing the roster", async () => {
    const add = post("classes/cls-1/students")
    const remove = post("classes/cls-1/students/stu-2/delete")
    const { sent } = await open("Kelas", { [add]: undefined, [remove]: undefined })
    const roster = await dialogFrom(/siswa kelas 5a/i)
    expect(button(/hapus budi/i, roster)).toBeDisabled()
    expect(within(roster).getByText(/ada jawaban/i)).toBeInTheDocument()
    expect(roster).toHaveAccessibleDescription(/Milik/)
    const edit = await dialogFrom(/ubah sari/i)
    expect(edit).not.toHaveAttribute("aria-describedby")
    await click("Batal", edit)
    fill("Nama siswa baru", "Tono", roster)
    await click(/tambah/i, roster)
    await waitFor(() => expect(sent(add)).toEqual([{ expectedUpdatedAt, name: "Tono", identifier: null }]))
    const dialog = await dialogFrom(/hapus sari/i)
    fill(/ketik/i, "Sari", dialog)
    await click("Hapus permanen", dialog)
    await waitFor(() => expect(sent(remove)).toEqual([{ expectedUpdatedAt, confirm: "Sari" }]))
  })

  it("keeps a roster from a later page open and refreshed after adding a student", async () => {
    let students: Array<unknown> = []
    await open("Kelas", {
      [get("classes")]: ({ query }: ApiCall) =>
        query.get("offset") === "200"
          ? page([{ ...klass, id: "cls-201", name: "6B", students, studentCount: students.length }])
          : page([klass], 200),
      [post("classes/cls-201/students")]: () => {
        students = [pupil("stu-9", "Tono")]
      }
    })
    await click(/muat lagi/i)
    const dialog = await dialogFrom(/siswa kelas 6b/i)
    fill("Nama siswa baru", "Tono", dialog)
    await click(/tambah/i, dialog)
    await within(await screen.findByRole("dialog")).findByText("Tono")
    expect(screen.getByText("5A")).toBeInTheDocument()
  })

  it("lists audit entries with grade corrections", async () => {
    const entry = {
      id: "a1",
      actorEmail: null,
      action: "result.correct",
      targetType: "result",
      targetId: "res-1",
      targetLabel: "Budi",
      detail: { reason: "Salah kunci", before: { score: 33 }, after: { score: 67 } },
      createdAt: V1
    }
    await open("Audit", { [get("audit")]: page([entry]) })
    await screen.findByText("Nilai dikoreksi")
    expect(screen.getByText("33 → 67 · Salah kunci")).toBeInTheDocument()
    expect(screen.getByText("Akun dihapus")).toBeInTheDocument()
  })
})
