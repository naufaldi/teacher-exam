import { expect, it, vi } from "vitest"
import { createTestApp } from "../../../__test__/sqlite-test-app"
import { parseBabBlocks } from "../../../curriculum/parse-bab"
import { measureRecall, report, summarize } from "./recall-harness"
import { bookAsPdf, CORPUS_QUERIES, normalize, PDF_QUERIES, readBook } from "./recall-set"

it("labels passages that exist in the named chapter or document", () => {
  for (const query of CORPUS_QUERIES) {
    const babs = parseBabBlocks(readBook(query.doc))
    for (const target of query.targets) {
      const body = normalize(babs.find((bab) => bab.num === target.bab)?.body ?? "")
      for (const anchor of target.anchors) expect(body, anchor).toContain(normalize(anchor))
    }
  }
  for (const doc of new Set(PDF_QUERIES.map((query) => query.doc))) {
    const pages = bookAsPdf(doc).map((page) => normalize(page.text))
    expect(pages.length).toBeLessThanOrEqual(60)
    for (const query of PDF_QUERIES.filter((entry) => entry.doc === doc)) {
      for (const anchor of query.targets.flatMap((target) => target.anchors)) {
        expect(pages.some((page) => page.includes(normalize(anchor))), anchor).toBe(true)
      }
    }
  }
})

it("keeps recall above the regression thresholds with well under a whole textbook", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const results = await measureRecall(createTestApp({ driver: "d1" }))
  warn.mockRestore()
  process.stdout.write(`\nRetrieval recall\n${report(results)}\n`)
  const group = (source?: string, kind?: string) =>
    summarize(results.filter((row) => (source ?? row.source) === row.source && (kind ?? row.kind) === row.kind))

  expect(group("corpus").recallAtK).toBeGreaterThanOrEqual(0.78)
  expect(group("pdf").recallAtK).toBeGreaterThanOrEqual(0.87)
  expect(group(undefined, "direct").recallAtK).toBeGreaterThanOrEqual(0.95)
  expect(group("corpus").contextRecall).toBeGreaterThanOrEqual(0.95)
  expect(group("pdf").contextRecall).toBeGreaterThanOrEqual(0.95)
  expect(group("corpus", "multi").contextRecall).toBeGreaterThanOrEqual(0.85)
  expect(group("corpus", "mixed").contextRecall).toBe(1)
  expect(group("corpus", "direct").chars).toBeLessThan(25_000)
  expect(group("corpus", "direct").lowRelevance).toBe(0)
}, 30_000)
