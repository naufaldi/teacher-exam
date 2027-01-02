import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import type { TestApp } from "../../__test__/sqlite-test-app"
import { ExportError, ExportService, type ExportServiceApi } from "../../api/services/export-service"
import { examApp, expectError, notFound, shared } from "./exam-fixtures"

const logo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const path = "/exams/e/export?format=pdf"

function setup(exam: object = {}, fail = false) {
  const calls: Array<{ format: string; exam: any; variant: string }> = []
  const render = (format: string): ExportServiceApi["exportExamPdf"] => (input, { variant }) => {
    calls.push({ format, exam: input, variant })
    return fail ? Effect.fail(new ExportError({ reason: "crash" })) : Effect.succeed(new TextEncoder().encode(format))
  }
  const exportServiceLayer = Layer.succeed(ExportService, {
    exportExamPdf: render("pdf"),
    exportExamDocx: render("docx")
  })
  const app = examApp({ exportServiceLayer })
  app.seed.exam({ ...shared, id: "e", title: "Ulangan Narasi", ...exam })
  app.seed.question({ examId: "e" })
  return { app, calls }
}
const fileName = async (app: TestApp, url: string) => (await app.get(url)).headers.get("content-disposition")

it("downloads an owned final exam in either format", async () => {
  const { app, calls } = setup()
  const pdf = await app.get(path)
  expect([pdf.status, pdf.body, pdf.headers.get("content-type"), pdf.headers.get("content-length")]).toEqual([
    200,
    "pdf",
    "application/pdf",
    "3"
  ])
  expect(pdf.headers.get("content-disposition")).toBe(`attachment; filename="Ulangan_Narasi.pdf"`)
  expect(calls[0]).toMatchObject({ format: "pdf", variant: "soal", exam: { id: "e", questions: [{ number: 1 }] } })

  const word = await app.get("/exams/e/export?format=docx&variant=kunci")
  expect([word.body, word.headers.get("content-type")]).toEqual(["docx", docx])
  expect(calls[1]).toMatchObject({ format: "docx", variant: "kunci" })
})

it("names downloads after the title and variant", async () => {
  const { app } = setup()
  const variants = ["lembar_jawaban", "soal_lembar_jawaban", "kunci", "pembahasan", "kisi_kisi", "kartu_soal"]
  for (const variant of variants) {
    expect(await fileName(app, `${path}&variant=${variant}`)).toContain(
      `"Ulangan_Narasi-${variant.replaceAll("_", "-")}.pdf"`
    )
  }
  app.store.exec("UPDATE exams SET title = 'IPAS / Kelas 5 / formatif'")
  expect(await fileName(app, path)).toContain("IPAS_Kelas_5_Ulangan_Harian")
  app.store.exec("UPDATE exams SET title = '!!!'")
  expect(await fileName(app, path)).toContain(`"ujian.pdf"`)
})

it("builds the kop from the exam's school and the saved profile", async () => {
  const { app, calls } = setup({ schoolName: "SD Lama" })
  app.store.exec("UPDATE user SET school = 'SD Profil' WHERE id = 'teacher'")
  expect((await app.patch("/me", { schoolLogo: "data:image/webp;base64,AAAA" })).status).toBe(400)
  expect((await app.patch("/me", { schoolAddress: "Jl. Melati 12", schoolLogo: logo })).status).toBe(200)
  await app.get(path)
  expect(calls[0]!.exam.kop).toEqual({ name: "SD Lama", address: "Jl. Melati 12", logoDataUrl: logo })
  app.store.exec("UPDATE exams SET school_name = NULL; UPDATE user SET school_address = NULL, school_logo = NULL")
  await app.get(path)
  expect(calls[1]!.exam.kop).toEqual({ name: "SD Negeri ___________", address: "", logoDataUrl: null })
})

it("exports a shared exam anonymously without the owner's details", async () => {
  const { app, calls } = setup()
  const res = await app.get("/public/exams/slug/export?format=docx&variant=kunci", { as: null })
  expect(res.body).toBe("docx")
  expect(res.headers.get("content-disposition")).toBe(`attachment; filename="Matematika_Kelas_5-kunci.docx"`)
  for (const key of ["userId", "kop"]) expect(calls[0]!.exam).not.toHaveProperty(key)
  await expectError(
    app.get("/public/exams/none/export?format=pdf", { as: null }),
    404,
    notFound("Public exam not found")
  )
})

it("refuses anonymous callers, drafts and other teachers' exams", async () => {
  const { app, calls } = setup({ status: "draft" })
  expect((await app.get(path, { as: null })).status).toBe(401)
  const theirs = app.seed.exam({ userId: "other", status: "final" })
  await expectError(app.get(`/exams/${theirs.id}/export?format=pdf`), 404, notFound())
  await expectError(app.get("/exams/none/export?format=pdf"), 404, notFound())
  for (const url of [path, "/exams/e/export?format=docx&variant=kisi_kisi"]) {
    await expectError(app.get(url), 400, {
      _tag: "ApiBadRequest",
      error: "Exam must be finalized before exporting",
      code: "BAD_REQUEST"
    })
  }
  expect(calls).toEqual([])
})

it("reports a failed render", async () => {
  const { app } = setup({}, true)
  for (const url of [path, "/public/exams/slug/export?format=pdf"]) {
    await expectError(app.get(url), 502, {
      _tag: "ApiExportFailed",
      error: "Berkas gagal dibuat. Coba unduh lagi sebentar lagi.",
      code: "EXPORT_FAILED"
    })
  }
})
