import { beforeEach, describe, expect, it } from "vitest"
import { interceptD1, samplePdf, withJobServices } from "../../__test__/jobs-fixture"
import { createTestApp } from "../../__test__/sqlite-test-app"
import { deleteMaterial, deleteUser } from "../../api/lib/admin-kit"
import { deleteTeacher } from "../pdf-deletion"
import { createPdfUpload, getPdfUploadDetail, softDeletePdfUpload } from "../pdf-upload-service"

const secret = "Teks rahasia materi"
const key = (id: string, userId = "teacher") => `documents/${userId}/${id}/original.pdf`
const othersOnly = [key("pdf-3", "other")]

async function setup(driver: "node" | "d1") {
  const app = withJobServices(createTestApp({ driver }))
  const faults = driver === "d1" ? await interceptD1(app) : {}
  app.seed.superAdmin("owner")
  const addPdf = (id: string, text: string, userId = "teacher") => {
    app.storage.objects.set(key(id, userId), samplePdf)
    app.seed.pdfUpload({ id, userId, fileName: `materi-${id}.pdf`, storageKey: key(id, userId), extractedText: text })
    app.store.prepare(
      "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES (?,?,'teacher_pdf',?,'{}')"
    )
      .run(`chunk-${id}`, id, text)
  }
  addPdf("pdf-1", secret)
  addPdf("pdf-2", "Materi lain")
  addPdf("pdf-3", "Materi rekan", "other")
  app.store.exec(
    "INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES ('c1','corpus:ipas:5','corpus','Buku','{}')"
  )
  const contentOf = (...ids: Array<string>) => {
    const marks = ids.map(() => "?").join(",")
    return {
      uploads: app.rows(`SELECT id, extracted_text FROM pdf_uploads WHERE id IN (${marks}) ORDER BY id`, ...ids),
      chunks: app.rows(`SELECT doc_id, content FROM document_chunks WHERE doc_id IN (${marks}) ORDER BY id`, ...ids)
    }
  }
  const makeRetriesDue = () => app.store.exec("UPDATE file_deletions SET next_attempt_at = 0")
  return {
    ...app,
    faults,
    addPdf,
    contentOf,
    makeRetriesDue,
    retry: async () => {
      makeRetriesDue()
      await app.runWorkers()
    },
    files: () => [...app.storage.objects.keys()].sort(),
    pending: () => app.rows("SELECT next_attempt_at AS at FROM file_deletions"),
    remove: (id: string) => app.outcome(softDeletePdfUpload("teacher", id)),
    adminRemove: (id: string) => app.outcome(deleteMaterial("owner", id, `materi-${id}.pdf`)),
    upload: () =>
      app.outcome(createPdfUpload("teacher", { name: "baru.pdf", type: "application/pdf", content: samplePdf })),
    removeAccount: async (as = "teacher") => (await app.post("/account", { confirm: "HAPUS" }, { as })).status
  }
}

describe.each(["node", "d1"] as const)("permanent PDF deletion on %s", (driver) => {
  let t: Awaited<ReturnType<typeof setup>>
  beforeEach(async () => {
    t = await setup(driver)
  })
  const byActor = [["teacher", (id: string) => t.remove(id)], [
    "super admin",
    (id: string) => t.adminRemove(id)
  ]] as const

  it.each(byActor)("%s erases the text, chunks and file of that PDF only", async (_, remove) => {
    const before = t.contentOf("pdf-2", "pdf-3", "corpus:ipas:5")
    expect(await remove("pdf-1")).toBe("ok")
    expect(t.contentOf("pdf-1")).toEqual({ uploads: [{ id: "pdf-1", extracted_text: null }], chunks: [] })
    expect(t.row("SELECT deleted_at FROM pdf_uploads WHERE id = 'pdf-1'").deleted_at).not.toBeNull()
    expect(t.contentOf("pdf-2", "pdf-3", "corpus:ipas:5")).toEqual(before)
    expect(t.files()).toEqual([...othersOnly, key("pdf-2")])
  })

  it.each(byActor)("%s succeeds while storage fails, and the file is removed later", async (_, remove) => {
    t.storage.failing = true
    expect(await remove("pdf-1")).toBe("ok")
    expect(t.contentOf("pdf-1").chunks).toEqual([])
    expect(await t.outcome(getPdfUploadDetail("teacher", "pdf-1"))).toBe("PdfUploadValidationError")
    await t.runWorkers()
    expect(t.files()).toContain(key("pdf-1"))
    t.storage.failing = false
    await t.retry()
    expect(t.files()).toEqual([...othersOnly, key("pdf-2")])
  })

  it.each(byActor)("%s changes nothing when the database write fails partway", async (_, remove) => {
    const before = t.contentOf("pdf-1")
    t.store.exec("CREATE TRIGGER refuse BEFORE UPDATE OF deleted_at ON pdf_uploads BEGIN SELECT RAISE(ABORT, 'x'); END")
    expect(await remove("pdf-1")).toBe("ApiDatabaseError")
    t.store.exec("DROP TRIGGER refuse")
    await t.retry()
    expect(t.contentOf("pdf-1")).toEqual(before)
    expect(t.files()).toHaveLength(3)
  })

  it("leaves another teacher's PDF and a PDF deleted before this release alone", async () => {
    t.store.exec("UPDATE pdf_uploads SET deleted_at = 1 WHERE id = 'pdf-1'")
    const before = t.contentOf("pdf-1", "pdf-3")
    expect(await t.remove("pdf-3")).toBe("PdfUploadValidationError")
    await t.retry()
    await t.remove("pdf-1")
    expect(t.contentOf("pdf-1", "pdf-3")).toEqual(before)
    expect(t.files()).toHaveLength(3)
  })

  it.each([
    ["teacher", async () => expect(await t.removeAccount()).toBe(200)],
    [
      "super admin",
      async () => expect(await t.outcome(deleteUser("owner", "teacher", "synthetic@example.invalid"))).toBe("ok")
    ]
  ])("account deletion by the %s erases only that teacher's content once storage recovers", async (_, remove) => {
    const before = t.contentOf("pdf-3", "corpus:ipas:5")
    t.storage.failing = true
    await remove()
    expect(t.rows("SELECT id FROM user WHERE id = 'teacher'")).toEqual([])
    expect(t.contentOf("pdf-1", "pdf-2")).toEqual({ uploads: [], chunks: [] })
    await t.runWorkers()
    expect(t.files()).toHaveLength(3)
    t.storage.failing = false
    await t.retry()
    expect(t.files()).toEqual(othersOnly)
    expect(t.contentOf("pdf-3", "corpus:ipas:5")).toEqual(before)
  })

  it("keeps a super admin's data when their own account deletion is refused", async () => {
    t.addPdf("pdf-admin", "Materi admin", "owner")
    const before = t.contentOf("pdf-admin")
    expect(await t.removeAccount("owner")).toBe(409)
    expect(await t.exec(deleteTeacher("owner"))).toBe(false)
    await t.runWorkers()
    expect(t.contentOf("pdf-admin")).toEqual(before)
    expect(t.files()).toContain(key("pdf-admin", "owner"))
  })

  it.each([() => t.remove("pdf-1"), () => t.removeAccount()])(
    "does not bring content back when it is deleted during processing",
    async (remove) => {
      t.store.exec("INSERT INTO ingest_jobs (id,pdf_upload_id,status) VALUES ('ingest','pdf-1','queued')")
      t.storage.onRead = remove
      await t.runWorkers()
      await t.runWorkers()
      expect(t.storage.reads).toBe(1)
      expect(t.contentOf("pdf-1").chunks).toEqual([])
      expect(t.contentOf("pdf-1").uploads.every((row) => row.extracted_text === null)).toBe(true)
      expect(t.files()).not.toContain(key("pdf-1"))
    }
  )

  it("leaves no file behind when the account is deleted while an upload is being stored", async () => {
    t.storage.onWrite = () => t.removeAccount()
    expect(await t.upload()).toBe("ApiDatabaseError")
    await t.retry()
    expect(t.files()).toEqual(othersOnly)
  })

  it("leaves no file behind when cleanup already ran before a slow upload finished storing", async () => {
    t.storage.beforeWrite = async () => {
      await t.removeAccount()
      await t.retry()
      expect(t.pending()).toEqual([])
    }
    expect(await t.upload()).toBe("ApiDatabaseError")
    expect(t.files()).toHaveLength(2)
    await t.retry()
    expect(t.files()).toEqual(othersOnly)
  })

  it("leaves no file behind when a slow upload finishes storing in the middle of its cleanup", async () => {
    const { promise: paused, resolve: resume } = Promise.withResolvers<void>()
    let workers = Promise.resolve()
    t.storage.beforeWrite = async () => {
      await t.removeAccount()
      t.makeRetriesDue()
      await new Promise<void>((resolve) => {
        t.storage.afterDelete = (removed) => {
          if (!removed.includes("/pdf-")) resolve()
          return paused
        }
        workers = t.runWorkers()
      })
    }
    expect(await t.upload()).toBe("ApiDatabaseError")
    expect(t.files()).toHaveLength(2)
    resume()
    await workers
    t.storage.afterDelete = undefined
    await t.retry()
    expect(t.files()).toEqual(othersOnly)
    expect(t.pending()).toEqual([])
  })

  it("never removes the file of a saved upload, even when D1 reported an error", async () => {
    expect(await t.upload()).toBe("ok")
    if (driver === "d1") {
      t.faults.loseBatchReply = true
      expect(await t.upload()).toBe("ApiDatabaseError")
      t.faults.loseBatchReply = false
    }
    await t.retry()
    const expected = driver === "d1" ? 4 : 3
    expect(t.rows("SELECT id FROM pdf_uploads WHERE user_id = 'teacher'")).toHaveLength(expected)
    expect(t.files()).toHaveLength(expected + 1)
  })

  it("settles to one clean state under double deletes, a crash and overlapping workers", async () => {
    t.storage.failing = true
    await Promise.all([t.remove("pdf-1"), t.remove("pdf-1")])
    t.storage.failing = false
    t.storage.crashing = true
    await t.remove("pdf-2")
    t.storage.crashing = false
    t.makeRetriesDue()
    await Promise.all([t.runWorkers(), t.runWorkers()])
    await t.runWorkers()
    expect(t.files()).toEqual(othersOnly)
    expect(t.pending()).toEqual([])
  })

  it("keeps retrying from 1 minute up to 256 minutes and logs no file name, key or text", async () => {
    t.storage.failing = true
    await t.remove("pdf-1")
    const waits: Array<number> = []
    for (let attempt = 0; attempt < 11; attempt++) {
      const startedAt = Date.now()
      await t.retry()
      waits.push(Math.floor((t.pending()[0].at - startedAt) / 60_000))
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 256, 256])
    await t.adminRemove("pdf-2")
    await t.retry()
    const logged = t.logs.join("\n")
    expect(logged).not.toBe("")
    for (const value of [secret, "pdf-1", "pdf-2", "/teacher/", "original.pdf", "materi-"]) {
      expect(logged).not.toContain(value)
    }
  })
})
