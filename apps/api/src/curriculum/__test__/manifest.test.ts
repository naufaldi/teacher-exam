import { type ExamSubject, phaseForGrade } from "@teacher-exam/shared"
import { Effect } from "effect"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { CurriculumService, CurriculumServiceLive } from "../../api/services/curriculum-service"
import { getCurriculumFallback } from "../../lib/curriculum"
import { diffBabManifest, manifestFromMarkdownFiles, readBabManifestDrift, selectChosenBabText } from "../bab-index"
import { isReadySibiPdfForGenerate } from "../catalog"
import { CURRICULUM_CORPUS } from "../corpus"
import { CURRICULUM_MANIFEST } from "../manifest"
import { listBabTopicsFromMarkdown } from "../parse-bab"
import { parseCpTipsFromCorpusText } from "../parse-cp"

const entry = (subjectKey: string, grade: number) =>
  CURRICULUM_MANIFEST.find((item) => item.subjectKey === subjectKey && item.grade === grade)

const SAMPLE = "## Bab 1: Bunyi\nKalimat unik satu.\n\n## Bab 2: Main\nKalimat unik dua.\n"

it("lists each subject and grade once with the phase of its grade", () => {
  expect(new Set(CURRICULUM_MANIFEST.map((item) => `${item.subjectKey}:${item.grade}`)).size).toBe(
    CURRICULUM_MANIFEST.length
  )
  expect(CURRICULUM_MANIFEST.filter((item) => item.phase !== phaseForGrade(item.grade))).toEqual([])
})

it.each([
  ["bahasa_indonesia", 5, true],
  ["matematika", 5, true],
  ["matematika", 6, true],
  ["bahasa_indonesia", 4, false],
  ["pendidikan_pancasila", 3, false],
  ["ipas", 1, false],
  ["muatan_lokal", 3, false]
])("generation readiness of %s kelas %i is %s", (subject, grade, ready) => {
  expect(isReadySibiPdfForGenerate(subject as ExamSubject, grade)).toBe(ready)
})

it("keeps source PDFs mapped independently of readiness", () => {
  const sourced = CURRICULUM_MANIFEST.filter((item) => item.sourceFilename !== undefined)
  expect(sourced).toHaveLength(25)
  expect(sourced.every((item) => item.sourceType === "sibi_pdf")).toBe(true)
  expect(entry("bahasa_indonesia", 3)?.sourceFilename).toBe("Indonesia_BS_KLS_III_Rev+.pdf")
  expect(entry("pendidikan_pancasila", 3)).toMatchObject({
    sourceFilename: "Pendidikan-Pancasila-BS-KLS-III.pdf",
    status: "missing"
  })
  for (const [subject, grade] of [["bahasa_indonesia", 4], ["bahasa_inggris", 1], ["ipas", 1]] as const) {
    expect(entry(subject, grade)).not.toHaveProperty("sourceFilename")
  }
})

it("loads the bundled corpus without a filesystem layer and falls back when a book is missing", async () => {
  const [book, again, missing] = await Effect.runPromise(
    Effect.gen(function*() {
      const curriculum = yield* CurriculumService
      return [
        yield* curriculum.getText("matematika", 5),
        yield* curriculum.getText("matematika", 5),
        yield* curriculum.getText("ipas", 1)
      ]
    }).pipe(Effect.provide(CurriculumServiceLive))
  )
  expect(book).toBe(CURRICULUM_CORPUS["matematika-kelas-5.md"])
  expect(again).toBe(book)
  expect(missing).toBe(getCurriculumFallback("ipas"))
})

it("lists each chapter once in order", () => {
  expect(listBabTopicsFromMarkdown(`## Bab 2: Main\na\n${SAMPLE}`)).toEqual([
    { bab: 1, title: "Bunyi", label: "Bab 1: Bunyi" },
    { bab: 2, title: "Main", label: "Bab 2: Main" }
  ])
  expect(listBabTopicsFromMarkdown("# Stub\n\nNo bab here.")).toEqual([])
})

it.each([
  [["Bab 2: Main"], "## Bab 2: Main\nKalimat unik dua."],
  [["Bab 9: Tidak ada"], ""],
  [["Ekosistem"], SAMPLE]
])("selects the text for %j", (topics, text) => {
  expect(selectChosenBabText(SAMPLE, topics)).toBe(text)
})

it("adds passages for a custom topic mixed with a chapter", () => {
  const book = `${SAMPLE}\n## Bab 3: Peluang\nPeluang munculnya angka pada dadu.\n`
  expect(selectChosenBabText(book, ["Bab 1: Bunyi", "Peluang dadu"])).toBe(
    "## Bab 1: Bunyi\nKalimat unik satu.\n\n## Bab 3: Peluang\nPeluang munculnya angka pada dadu."
  )
})

it("reports edited, added and removed chapters against the chapter manifest", () => {
  const manifest = (file: string, markdown: string) => manifestFromMarkdownFiles([{ file, markdown }])
  const committed = manifest("a.md", SAMPLE)
  const edited = "## Bab 1: Bunyi\nDiubah.\n\n## Bab 3: Baru\nIsi.\n"
  expect(diffBabManifest(committed, manifest("a.md", edited))).toEqual([
    { file: "a.md", bab: 1, reason: "hash-mismatch" },
    { file: "a.md", bab: 3, reason: "missing-in-manifest" },
    { file: "a.md", bab: 2, reason: "missing-on-disk" }
  ])
  expect(diffBabManifest(committed, manifest("b.md", SAMPLE)).map((drift) => drift.reason)).toEqual([
    "missing-in-manifest",
    "missing-in-manifest",
    "missing-on-disk",
    "missing-on-disk"
  ])

  const dir = mkdtempSync(join(tmpdir(), "bab-manifest-"))
  const path = join(dir, "bab-manifest.json")
  writeFileSync(join(dir, "a.md"), SAMPLE.replace("dua", "tiga"))
  writeFileSync(path, JSON.stringify(committed))
  expect(readBabManifestDrift(dir, path)).toEqual([{ file: "a.md", bab: 2, reason: "hash-mismatch" }])
  writeFileSync(path, "{}")
  expect(() => readBabManifestDrift(dir, path)).toThrow("Invalid bab manifest")
})

it("reads up to four CP tips, skipping placeholders and shortening long ones", () => {
  const bullets = ["Menyimak: ...", "Membaca: memahami teks.", "Menulis kalimat", `Bilangan: ${"x".repeat(200)}`]
  const section = [...bullets, "Aljabar: pola.", "Data: tabel."].map((bullet) => `- ${bullet}`).join("\n")
  expect(parseCpTipsFromCorpusText(`# Test\n\n## Capaian Pembelajaran\n${section}\n\n## Bab 1: Foo\n- Lain: isi`))
    .toEqual([
      { label: "Membaca.", description: "memahami teks." },
      { label: "Menulis.", description: "Menulis kalimat" },
      { label: "Bilangan.", description: `${"x".repeat(99)}…` },
      { label: "Aljabar.", description: "pola." }
    ])
  expect(parseCpTipsFromCorpusText("# Title only\n\n## Bab 1: Foo")).toEqual([])
})
