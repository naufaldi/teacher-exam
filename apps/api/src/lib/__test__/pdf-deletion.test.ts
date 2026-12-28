import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type DeletionFixture, deletionFixture } from "../../__test__/pdf-deletion-fixture"

vi.mock("@teacher-exam/db", async () => ({ ...(await import("@teacher-exam/db/schema")), db: undefined }))

const owner = "guru-a"
const colleague = "guru-b"
const secret = "Teks rahasia materi"

describe.each(["Node SQLite", "D1"] as const)("permanent PDF deletion on %s", (adapter) => {
  let t: DeletionFixture
  let directory: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pdf-deletion-"))
    t = deletionFixture(adapter, join(directory, "test.sqlite"))
    t.addPdf(owner, "pdf-1", secret)
    t.addPdf(owner, "pdf-2", "Materi lain")
    t.addPdf(colleague, "pdf-3", "Materi rekan")
    t.store.exec(
      `INSERT INTO document_chunks (id,doc_id,source,content,metadata) VALUES ('corpus-1','corpus:ipas:5','corpus','Buku Siswa','{}')`
    )
  })

  afterEach(async () => {
    await t.close()
    rmSync(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
  })

  const teacherDeletes = (id: string, userId = owner) => t.teacherDeletesPdf(userId, id)
  const adminDeletes = (id: string) => t.adminDeletesPdf(id)

  describe.each([["teacher", teacherDeletes], ["super admin", adminDeletes]] as const)("by the %s", (_, remove) => {
    it("erases the text, chunks and file of that PDF only", async () => {
      const before = t.contentOf("pdf-2", "pdf-3", "corpus:ipas:5")

      expect(await remove("pdf-1")).toBe("ok")

      expect(t.contentOf("pdf-1")).toEqual({ uploads: [{ id: "pdf-1", extracted_text: null }], chunks: [] })
      expect(t.store.prepare("SELECT deleted_at IS NOT NULL AS deleted FROM pdf_uploads WHERE id = 'pdf-1'").get())
        .toEqual({ deleted: 1 })
      expect(t.contentOf("pdf-2", "pdf-3", "corpus:ipas:5")).toEqual(before)
      expect(t.files()).toEqual([`documents/${owner}/pdf-2/original.pdf`, `documents/${colleague}/pdf-3/original.pdf`])
    })

    it("reports success when storage fails, then removes the file on its own", async () => {
      t.storage.failing = true
      expect(await remove("pdf-1")).toBe("ok")
      expect(t.contentOf("pdf-1").chunks).toEqual([])
      expect(t.files()).toContain(`documents/${owner}/pdf-1/original.pdf`)
      expect(await t.teacherReadsPdf(owner, "pdf-1")).toBe("PdfUploadValidationError")

      await t.runWorkers()
      expect(t.files()).toContain(`documents/${owner}/pdf-1/original.pdf`)

      t.storage.failing = false
      t.makeRetriesDue()
      await t.runWorkers()
      expect(t.files()).toEqual([`documents/${owner}/pdf-2/original.pdf`, `documents/${colleague}/pdf-3/original.pdf`])
    })

    it("changes nothing when the database write fails partway", async () => {
      const before = t.contentOf("pdf-1")
      t.store.exec(
        "CREATE TRIGGER refuse_delete BEFORE UPDATE OF deleted_at ON pdf_uploads BEGIN SELECT RAISE(ABORT, 'synthetic'); END"
      )

      expect(await remove("pdf-1")).toBe("ApiDatabaseError")
      t.store.exec("DROP TRIGGER refuse_delete")
      t.makeRetriesDue()
      await t.runWorkers()

      expect(t.contentOf("pdf-1")).toEqual(before)
      expect(t.files()).toHaveLength(3)
    })
  })

  it("refuses to delete another teacher's PDF", async () => {
    const before = t.contentOf("pdf-3")
    expect(await teacherDeletes("pdf-3")).toBe("PdfUploadValidationError")
    expect(t.contentOf("pdf-3")).toEqual(before)
    expect(t.files()).toHaveLength(3)
  })

  describe.each(
    [["teacher", () => t.teacherDeletesAccount(owner)], [
      "super admin",
      () => t.adminDeletesUser(owner)
    ]] as const
  )("account deleted by the %s", (_, removeAccount) => {
    it("erases that teacher's chunks and files after storage recovers, and nobody else's", async () => {
      const before = t.contentOf("pdf-3", "corpus:ipas:5")
      t.storage.failing = true
      expect(await removeAccount()).toBe("ok")

      expect(t.store.prepare("SELECT id FROM user WHERE id = ?").all(owner)).toEqual([])
      expect(t.contentOf("pdf-1", "pdf-2")).toEqual({ uploads: [], chunks: [] })
      await t.runWorkers()
      expect(t.files()).toHaveLength(3)

      t.storage.failing = false
      t.makeRetriesDue()
      await t.runWorkers()
      expect(t.files()).toEqual([`documents/${colleague}/pdf-3/original.pdf`])
      expect(t.contentOf("pdf-3", "corpus:ipas:5")).toEqual(before)
    })
  })

  it("keeps a super admin's data when their own account deletion is refused", async () => {
    t.addPdf("owner", "pdf-admin", "Materi admin")
    const before = t.contentOf("pdf-admin")
    expect(await t.teacherDeletesAccount("owner")).toBe("HTTP 409")
    expect(await t.deletesAccountPastRoleCheck("owner")).toBe(false)
    await t.runWorkers()
    expect(t.contentOf("pdf-admin")).toEqual(before)
    expect(t.files()).toContain("documents/owner/pdf-admin/original.pdf")
  })

  it.each(["pdf", "account"])(
    "does not bring content back when the %s is deleted during processing",
    async (target) => {
      t.queueIngest("pdf-1")
      t.storage.onRead = () => target === "pdf" ? teacherDeletes("pdf-1") : t.teacherDeletesAccount(owner)
      await t.runWorkers()
      await t.runWorkers()

      expect(t.storage.reads).toBe(1)
      expect(t.contentOf("pdf-1").chunks).toEqual([])
      expect(t.contentOf("pdf-1").uploads.every((row) => row.extracted_text === null)).toBe(true)
      expect(t.files()).not.toContain(`documents/${owner}/pdf-1/original.pdf`)
    }
  )

  it("leaves no file behind when the account is deleted while an upload is being stored", async () => {
    t.storage.onWrite = () => t.teacherDeletesAccount(owner)
    expect(await t.teacherUploads(owner)).toBe("ApiDatabaseError")

    t.makeRetriesDue()
    await t.runWorkers()
    expect(t.files()).toEqual([`documents/${colleague}/pdf-3/original.pdf`])
  })

  it("leaves no file behind when cleanup already ran before a slow upload finished storing", async () => {
    t.storage.beforeWrite = async () => {
      await t.teacherDeletesAccount(owner)
      t.makeRetriesDue()
      await t.runWorkers()
      expect(t.pendingRemovals()).toBe(0)
    }
    expect(await t.teacherUploads(owner)).toBe("ApiDatabaseError")
    expect(t.files()).toHaveLength(2)

    t.makeRetriesDue()
    await t.runWorkers()
    expect(t.files()).toEqual([`documents/${colleague}/pdf-3/original.pdf`])
  })

  it("leaves no file behind when a slow upload finishes storing in the middle of its cleanup", async () => {
    let resume = () => {}
    const paused = new Promise<void>((resolve) => (resume = resolve))
    let workers = Promise.resolve()
    t.storage.beforeWrite = async () => {
      await t.teacherDeletesAccount(owner)
      t.makeRetriesDue()
      await new Promise<void>((resolve) => {
        t.storage.afterDelete = (key) => {
          if (!key.includes("/pdf-")) resolve()
          return paused
        }
        workers = t.runWorkers()
      })
    }
    expect(await t.teacherUploads(owner)).toBe("ApiDatabaseError")
    expect(t.files()).toHaveLength(2)
    resume()
    await workers
    t.storage.afterDelete = undefined

    t.makeRetriesDue()
    await t.runWorkers()
    expect(t.files()).toEqual([`documents/${colleague}/pdf-3/original.pdf`])
    expect(t.pendingRemovals()).toBe(0)
  })

  it.runIf(adapter === "D1")("keeps the file of an upload that was saved although D1 reported an error", async () => {
    t.faults.loseBatchReply = true
    expect(await t.teacherUploads(owner)).toBe("ApiDatabaseError")
    t.faults.loseBatchReply = false
    t.makeRetriesDue()
    await t.runWorkers()
    expect(t.store.prepare("SELECT count(*) AS n FROM pdf_uploads WHERE user_id = ?").get(owner)).toEqual({ n: 3 })
    expect(t.files()).toHaveLength(4)
  })

  it("never removes the file of an upload that finished", async () => {
    expect(await t.teacherUploads(owner)).toBe("ok")
    t.makeRetriesDue()
    await t.runWorkers()
    expect(t.files()).toHaveLength(4)
  })

  it("settles to one clean state under double deletes and overlapping workers", async () => {
    t.storage.failing = true
    await Promise.all([teacherDeletes("pdf-1"), teacherDeletes("pdf-1"), teacherDeletes("pdf-2")])
    t.storage.failing = false
    t.makeRetriesDue()
    await Promise.all([t.runWorkers(), t.runWorkers()])
    await t.runWorkers()

    expect(t.files()).toEqual([`documents/${colleague}/pdf-3/original.pdf`])
    expect(t.pendingRemovals()).toBe(0)
  })

  it("removes the file after a crash between the delete and the storage call", async () => {
    t.storage.crashing = true
    await teacherDeletes("pdf-1")
    t.storage.crashing = false
    t.makeRetriesDue()
    await t.runWorkers()
    expect(t.files()).not.toContain(`documents/${owner}/pdf-1/original.pdf`)
  })

  it("keeps retrying however long storage stays down, waiting 1 minute at first and never over 5 hours", async () => {
    t.storage.failing = true
    await teacherDeletes("pdf-1")
    const waits: Array<number> = []
    for (let attempt = 0; attempt < 12; attempt++) {
      t.makeRetriesDue()
      const startedAt = Date.now()
      await t.runWorkers()
      const row = t.store.prepare("SELECT next_attempt_at AS at FROM file_deletions").get() as { at: number }
      waits.push(Math.floor((row.at - startedAt) / 60_000))
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 256, 256, 256])
  })

  it("logs no file name, key or text when storage fails", async () => {
    t.storage.failing = true
    await teacherDeletes("pdf-1")
    await adminDeletes("pdf-2")
    t.makeRetriesDue()
    await t.runWorkers()

    const logged = t.logs.join("\n")
    expect(logged).not.toBe("")
    for (const value of [secret, "pdf-1", "pdf-2", owner, "original.pdf", "materi-"]) {
      expect(logged).not.toContain(value)
    }
  })

  it("leaves a PDF deleted before this release alone", async () => {
    t.store.exec("UPDATE pdf_uploads SET deleted_at = 1 WHERE id = 'pdf-1'")
    const before = t.contentOf("pdf-1")
    t.makeRetriesDue()
    await t.runWorkers()
    await teacherDeletes("pdf-1")
    expect(t.contentOf("pdf-1")).toEqual(before)
    expect(t.files()).toHaveLength(3)
  })
})
