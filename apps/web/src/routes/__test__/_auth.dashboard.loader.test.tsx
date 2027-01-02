import { describe, expect, it, vi } from "vitest"
import { api } from "../../lib/api"
import { pendingApiOk } from "../../lib/api-test-utils"
import { makeExam } from "../../test/fixtures/exam"
import { Route } from "../_auth.dashboard"

describe("dashboard loader", () => {
  it("requests exams and the catalog together", async () => {
    const exams = pendingApiOk([makeExam()])
    vi.spyOn(api.exams, "list").mockReturnValueOnce(exams.promise)
    const catalog = vi.spyOn(api.curriculum, "catalog").mockReturnValueOnce(pendingApiOk([]).promise)

    const loader = Route.options.loader as unknown as () => Promise<unknown>
    void loader()

    expect(catalog).toHaveBeenCalledTimes(1)
  })
})
