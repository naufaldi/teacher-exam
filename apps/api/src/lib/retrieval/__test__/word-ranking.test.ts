import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import { makeWordRanking } from "../word-ranking"

setFlagsFromString("--expose-gc")
const collectGarbage = runInNewContext("gc") as () => void

function heapMegabytes() {
  collectGarbage()
  return process.memoryUsage().heapUsed / 1024 / 1024
}

it("keeps memory flat when a very long topic list matches almost nothing", () => {
  const query = Array.from({ length: 30_000 }, (_, index) => `x${index}q`).join(" ")
  const ranking = makeWordRanking([query])
  const before = heapMegabytes()
  for (let index = 0; index < 1200; index++) ranking.add(index === 700 ? "bab tentang x29999q" : "isi buku lain")
  const growth = heapMegabytes() - before

  expect(growth).toBeLessThan(20)
  const scores = ranking.scores()[0] ?? []
  expect(scores.flatMap((score, index) => score > 0 ? [index] : [])).toEqual([700])
})
