import { describe, expect, it } from "vitest"

import { robotsMetaForPath, syncRobotsMeta } from "../robots-meta.js"

describe("robotsMetaForPath", () => {
  it("marks protected teacher routes noindex", () => {
    for (
      const path of [
        "/dashboard",
        "/generate",
        "/review",
        "/history",
        "/kelas",
        "/analytics",
        "/templates",
        "/profile",
        "/akun",
        "/admin",
        "/onboarding",
        "/preview",
        "/bank-soal",
        "/correction/exam-1",
        "/ujian-online/exam-1",
        "/help/notasi-matematika"
      ]
    ) {
      expect(robotsMetaForPath(path)).toBe("noindex, nofollow")
    }
  })

  it("marks token exam links and the admin login noindex", () => {
    expect(robotsMetaForPath("/ujian/KODE123")).toBe("noindex, nofollow")
    expect(robotsMetaForPath("/masuk-admin")).toBe("noindex, nofollow")
  })

  it("leaves public pages indexable", () => {
    for (const path of ["/", "/bank-soal-publik", "/privacy", "/kebijakan-privasi", "/share/abc123"]) {
      expect(robotsMetaForPath(path)).toBeNull()
    }
  })
})

describe("syncRobotsMeta", () => {
  it("adds noindex on a protected path and removes it on a public path", () => {
    syncRobotsMeta("/dashboard")
    expect(document.head.querySelector("meta[name=\"robots\"]")?.getAttribute("content")).toBe(
      "noindex, nofollow"
    )

    syncRobotsMeta("/")
    expect(document.head.querySelector("meta[name=\"robots\"]")).toBeNull()
  })
})
