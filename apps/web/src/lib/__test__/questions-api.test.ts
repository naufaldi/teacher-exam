import { expect, it, vi } from "vitest"
import { makeMcqSingle } from "../../test/fixtures/exam.js"
import { api, unwrapApiEither } from "../api.js"

it("api.questions.undoRegenerate POSTs without a body and decodes the restored question", async () => {
  const mockFetch = vi.fn().mockResolvedValueOnce(
    new Response(JSON.stringify(makeMcqSingle(1)), { status: 200, headers: { "Content-Type": "application/json" } })
  )
  globalThis.fetch = mockFetch

  const restored = unwrapApiEither(await api.questions.undoRegenerate("q-1"))

  expect(restored.text).toBe("Soal nomor 1")
  expect(mockFetch).toHaveBeenCalledWith(
    "/api/questions/q-1/undo-regenerate",
    expect.objectContaining({ method: "POST" })
  )
  expect(mockFetch.mock.calls[0]![1].body).toBeUndefined()
})
