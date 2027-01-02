import type { Question } from "@teacher-exam/shared"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { fakeAi } from "../../__test__/fake-exam-ai"
import { AiGenerationError } from "../../errors"
import type { GenerateRawInput } from "../../services/AiService"
import { checkAnswerKeys, selectForAnswerKeyCheck } from "../answer-key-check"
import { checkReplacementQuality, checkSheetQuality, qualityScores } from "../question-quality-checks"
import { chunkPdfPages } from "../retrieval/chunk-text"
import { appendTeacherPdfMaterial } from "../retrieval/retrieval-service"
import { citeQuestionSourcePage, formatChunkWithPage, sourcePageFromMaterial } from "../source-page"

const STEMS = "Hewan Planet Insang Mencair Matahari Daun Gravitasi Vakum Magnet Angin".split(" ")
const q = (number: number, overrides: Record<string, unknown> = {}) =>
  ({
    _tag: "mcq_single",
    id: `q${number}`,
    examId: "e",
    number,
    text: `${STEMS[(number - 1) % 10]} ....`,
    topic: "Energi",
    difficulty: "sedang",
    status: "accepted",
    validationStatus: null,
    validationReason: null,
    createdAt: "",
    options: { a: `satu ${number}`, b: `dua ${number}`, c: `tiga ${number}`, d: `empat ${number}` },
    correct: "abcd"[number % 4],
    ...overrides
  }) as unknown as Question
const sheet = (overrides: Record<string, unknown> = {}, n = 10) =>
  Array.from({ length: n }, (_, i) => q(i + 1, overrides))
const spec = {
  composition: { mcqSingle: 10, mcqMulti: 0, trueFalse: 0 },
  difficultyDist: { mudah: 1, sedang: 8, sulit: 1 },
  topics: ["Energi"]
}
const codes = (questions: Array<Question>, change: Record<string, unknown> = {}) =>
  [...checkSheetQuality(questions, { ...spec, ...change }).values()].flat().map((f) => f.code)
const three = (code: string) => [code, code, code]
const babs = { topics: ["Bab 1: Energi", "Bab 2: Gaya"] }
const chosen = { difficultyDist: { mudah: 2, sedang: 6, sulit: 2 } }
const twin = { options: (q(1) as any).options, correct: "b" }
const long = "Hewan pemakan daging yang berburu mangsa pada malam hari di hutan lebat disebut"

describe("sheet quality", () => {
  it.each([
    ["clean", sheet(), {}, []],
    ["wrong type", sheet(), { composition: { mcqSingle: 8, mcqMulti: 0, trueFalse: 2 } }, ["type_mix", "type_mix"]],
    ["off mix", sheet(), { difficultyDist: { mudah: 8, sedang: 2, sulit: 0 } }, three("difficulty_mix")],
    ["chosen level", sheet(), { ...chosen, chosenDifficulty: "sedang" }, []],
    ["other level", sheet(), { ...chosen, chosenDifficulty: "mudah" }, three("difficulty_mix")],
    ["missing topic", sheet({ topic: "Bab 1: Energi" }), babs, ["topic_coverage"]],
    ["numbered topic", sheet({ topic: "1. Bab 1: Energi" }), babs, ["topic_coverage"]],
    ["unmatched topic", sheet({ topic: "Lain-lain" }), babs, []],
    ["lopsided key", sheet({ correct: "a" }), {}, three("answer_balance")]
  ])("%s", (_, questions, change, expected) => expect(codes(questions, change)).toEqual(expected))

  it("records per-question problems, skips placeholders and scores the sheet", () => {
    const questions = sheet()
    const flagged = (validationReason: string) => ({ validationStatus: "needs_review", validationReason })
    questions[2] = q(3, { options: { a: "Akar", b: "akar ", c: "Daun", d: "Bunga" } })
    expect(qualityScores(checkSheetQuality(questions, spec), 10)).toMatchObject({
      duplicate_options: 0.9,
      near_duplicate: 1,
      overall: 0.9
    })
    questions[3] = q(4, flagged("LaTeX validation failed: x"))
    questions[4] = q(5, flagged("Kunci tidak sesuai diagram: y"))
    questions[5] = q(6, { ...twin, text: questions[0]!.text.toUpperCase() })
    questions[9] = q(10, { generationFailed: true, options: { a: "—", b: "—", c: "—", d: "—" } })
    const findings = checkSheetQuality(questions, spec)
    expect([...findings].map(([n, [f]]) => [n, f!.code])).toEqual([
      [3, "duplicate_options"],
      [4, "invalid_latex"],
      [5, "figure_mismatch"],
      [6, "near_duplicate"]
    ])
    expect(findings.get(4)).toEqual([{ code: "invalid_latex", message: "LaTeX validation failed: x" }])
    expect(findings.get(6)![0]!.message).toContain("1")
  })

  it.each([
    [long, long, twin, 1],
    [long, `${long} juga`, twin, 1],
    [long, long, {}, 0],
    ["Berapakah hasil dari 12 x 5 jika dikalikan lagi?", "Berapakah hasil dari 12 x 6 jika dikalikan lagi?", twin, 0]
  ])("compares a replacement with its sibling (%#)", (before, after, key, found) => {
    expect(checkReplacementQuality(q(2, { text: after, ...key }), [q(1, { text: before })])).toHaveLength(found)
  })
})

describe("answer key check", () => {
  const exam = { subject: "IPAS", grade: 5, material: "materi" }
  const fake = (reply: Effect.Effect<string, AiGenerationError>) => {
    const calls: Array<GenerateRawInput> = []
    const ai = fakeAi({
      generateRaw: (input) => {
        calls.push(input)
        return reply
      }
    })
    return { ai, calls }
  }

  it.each([["off", 0], ["sampled", 5], ["always", 20]] as const)("selects for %s", (mode, size) => {
    const selected = selectForAnswerKeyCheck(sheet({}, 20), mode)
    expect(selected).toHaveLength(size)
    if (size > 0) expect(selected.at(-1)!.number).toBeGreaterThan(10)
  })

  it("solves without the key and flags disagreements", async () => {
    const answers = [{ number: 1, answer: "c" }, { number: 2, answer: ["c", "a"] }, {
      number: 3,
      answer: ["B", "B", "B"]
    }]
    const { ai, calls } = fake(Effect.succeed(JSON.stringify({ answers })))
    const statements = [{ text: "x", answer: true }, { text: "y", answer: false }, { text: "z", answer: true }]
    const list = [q(1), q(2, { _tag: "mcq_multi", correct: ["a", "c"] }), q(3, { _tag: "true_false", statements })]
    const findings = await Effect.runPromise(checkAnswerKeys(ai, exam, list, "always"))
    expect([...findings.keys()]).toEqual([1, 3])
    expect(findings.get(1)?.[0]?.code).toBe("answer_key_mismatch")
    expect(calls).toMatchObject([{
      plainText: true,
      operation: "validation",
      system: expect.stringContaining("materi")
    }])
    expect(calls[0]!.user).not.toMatch(/correct|answer/)
  })

  it("makes no call when off and ignores provider failures", async () => {
    const { ai, calls } = fake(Effect.fail(new AiGenerationError({ cause: "down" })))
    expect((await Effect.runPromise(checkAnswerKeys(ai, exam, [q(1)], "off"))).size).toBe(0)
    expect(calls).toHaveLength(0)
    expect((await Effect.runPromise(checkAnswerKeys(ai, exam, [q(1)], "always"))).size).toBe(0)
  })
})

describe("source page", () => {
  const MATERIAL = [
    "[hal. 3]\nKondensasi terjadi ketika uap air mendingin di ketinggian dan berubah menjadi titik-titik air yang membentuk awan.",
    "[hal. 8]\nSimbiosis mutualisme menguntungkan kedua pihak. Lebah memperoleh nektar, sementara bunga terbantu penyerbukannya.",
    "[hal. 12]\nCermin cembung menyebarkan cahaya dan dipakai sebagai kaca spion kendaraan."
  ].join("\n\n")
  const COMBINED = appendTeacherPdfMaterial(
    "## Bab 4: Air\nInfiltrasi adalah peresapan air hujan ke dalam tanah melalui pori-pori. " +
      "Uap air yang mendingin membentuk awan di langit.",
    MATERIAL
  )
  const chunks = chunkPdfPages([
    { page: 2, text: "Ekosistem sekolah dan rantai makanan di halaman kelas." },
    { page: 9, text: "Fotosintesis mengubah cahaya matahari menjadi makanan pada daun." }
  ])
  const CHUNKED = chunks.map((chunk) => formatChunkWithPage(chunk.content, chunk.metadata)).join("\n\n")

  it.each([
    ["Rantai makanan di ekosistem sekolah terjadi pada makhluk hidup.", CHUNKED, 2],
    ["Mengapa lebah membantu penyerbukan bunga?", MATERIAL, 8],
    ["Siapakah presiden pertama Indonesia?", MATERIAL, undefined],
    ["Berapa harga satu kendaraan roda empat di pasar induk Jakarta?", MATERIAL, undefined],
    ["25 + 100 = ...", "[hal. 25]\nHemat air 100 liter\n25", undefined],
    ["Peresapan air hujan ke dalam tanah melalui pori disebut ...", COMBINED, undefined],
    ["Apa yang dibentuk uap air di langit?", COMBINED, undefined],
    ["Mengapa kaca spion memakai cermin cembung?", COMBINED, 12]
  ])("cites %s", (text, material, page) => expect(sourcePageFromMaterial(text, material)).toBe(page))

  it("keeps a known model page, drops an unknown one and uses the key as evidence", () => {
    expect(sourcePageFromMaterial("Soal umum tanpa kata kunci.", MATERIAL, 8)).toBe(8)
    const options = { a: "Kondensasi", b: "Evaporasi", c: "Infiltrasi", d: "Presipitasi" }
    const cloud = q(1, { text: "Proses terbentuknya awan disebut ...", options, correct: "a" })
    expect(citeQuestionSourcePage(cloud, MATERIAL).sourcePage).toBe(3)
    const stray = q(1, { text: "Siapakah presiden pertama Indonesia?", options, correct: "a", sourcePage: 99 })
    expect(citeQuestionSourcePage(stray, MATERIAL)).not.toHaveProperty("sourcePage")
  })
})
