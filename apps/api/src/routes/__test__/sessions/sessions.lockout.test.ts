import { db } from "@teacher-exam/db"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import { makeChain } from "../helpers.js"
import { buildHttpApiTestApp } from "../http-api-setup.js"

const NOW = "2024-01-01T00:00:00.000Z"
const SCHOOL_IP = "203.0.113.50"

function makeSessionRow() {
  return {
    id: "ses-1",
    examId: "exam-1",
    classId: "cls-1",
    sessionCode: "ABC123",
    opensAt: new Date(Date.now() - 60 * 60_000),
    closesAt: new Date(Date.now() + 60 * 60_000),
    durationMinutes: 90,
    status: "open",
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW)
  }
}

function makeStudent(name: string, token: string) {
  return {
    id: `ss-${token}`,
    sessionId: "ses-1",
    studentId: null,
    studentName: name,
    identifier: null,
    token,
    joinedAt: new Date(NOW),
    submittedAt: null,
    answers: null
  }
}

describe("public session lockout", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    let enrolls = 0
    ;(db.select as Mock).mockImplementation(() => makeChain([makeSessionRow()]))
    ;(db.insert as Mock).mockReturnValue({
      values: vi.fn(() => ({
        returning: vi.fn(() => {
          enrolls += 1
          const name = enrolls === 1 ? "Budi" : "Siti"
          return makeChain([makeStudent(name, `tok-${enrolls}`)])
        })
      }))
    })
  })

  it("does not lock a classmate who shares the school IP", async () => {
    const app = buildHttpApiTestApp({
      authenticated: false,
      publicBankRateLimit: { windows: [{ windowMs: 60_000, max: 1 }] }
    })
    const headers = {
      "content-type": "application/json",
      "x-teacher-exam-peer": SCHOOL_IP,
      "cf-connecting-ip": SCHOOL_IP
    }

    const budi = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ studentName: "Budi" })
    })
    const budiAgain = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ studentName: "Budi" })
    })
    const siti = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers,
      body: JSON.stringify({ studentName: "Siti" })
    })

    expect(budi.status).toBe(201)
    expect(budiAgain.status).toBe(429)
    expect(siti.status).toBe(201)
  })

  it("stops one school IP from opening a start window for every name", async () => {
    let started = 0
    ;(db.insert as Mock).mockReturnValue({
      values: vi.fn(() => ({
        returning: vi.fn(() => {
          started += 1
          return makeChain([makeStudent(`Murid ${started}`, `tok-cap-${started}`)])
        })
      }))
    })
    const app = buildHttpApiTestApp({
      authenticated: false,
      publicBankRateLimit: {
        windows: [{ windowMs: 60_000, max: 30 }],
        ipCeiling: { windows: [{ windowMs: 60_000, max: 2 }] }
      }
    })
    const headersFor = (ip: string) => ({
      "content-type": "application/json",
      "x-teacher-exam-peer": ip,
      "cf-connecting-ip": ip
    })

    const ani = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers: headersFor(SCHOOL_IP),
      body: JSON.stringify({ studentName: "Ani" })
    })
    const cici = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers: headersFor(SCHOOL_IP),
      body: JSON.stringify({ studentName: "Cici" })
    })
    const dedi = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers: headersFor(SCHOOL_IP),
      body: JSON.stringify({ studentName: "Dedi" })
    })
    const eka = await app.request("/api/sessions/ABC123/start", {
      method: "POST",
      headers: headersFor("203.0.113.51"),
      body: JSON.stringify({ studentName: "Eka" })
    })

    expect(ani.status).toBe(201)
    expect(cici.status).toBe(201)
    expect(dedi.status).toBe(429)
    expect(eka.status).toBe(201)
  })

  it("keys autosave by student token, not by the shared school IP", async () => {
    ;(db.update as Mock).mockReturnValue(makeChain([{ id: "ss-x" }]))
    ;(db.select as Mock).mockImplementation(() => makeChain([makeSessionRow()]))
    const app = buildHttpApiTestApp({
      authenticated: false,
      publicBankRateLimit: { windows: [{ windowMs: 60_000, max: 2 }] }
    })
    const headers = {
      "content-type": "application/json",
      "x-teacher-exam-peer": SCHOOL_IP,
      "cf-connecting-ip": SCHOOL_IP
    }
    const save = (token: string) =>
      app.request("/api/sessions/ABC123/answers", {
        method: "PUT",
        headers,
        body: JSON.stringify({ token, answers: {} })
      })

    const statuses = [] as Array<number>
    for (const token of ["tok-a", "tok-b", "tok-c", "tok-d"]) {
      statuses.push((await save(token)).status)
    }
    const sameStudent = [(await save("tok-a")).status, (await save("tok-a")).status]

    expect(statuses).not.toContain(429)
    expect(sameStudent).toContain(429)
  })
})
