import type { Question } from "@teacher-exam/shared"
import { describe, expect, it } from "vitest"
import { chunkPdfPages } from "../retrieval/chunk-text"
import { appendTeacherPdfMaterial } from "../retrieval/retrieval-service"
import { citeQuestionSourcePage, formatChunkWithPage, sourcePageFromMaterial } from "../source-page"

describe("source page citation", () => {
  it("cites the page whose text matches the soal", () => {
    const chunks = chunkPdfPages([
      { page: 2, text: "Ekosistem sekolah dan rantai makanan di halaman kelas." },
      { page: 9, text: "Fotosintesis mengubah cahaya matahari menjadi makanan pada daun." }
    ])
    const material = chunks.map((chunk) => formatChunkWithPage(chunk.content, chunk.metadata)).join("\n\n")

    expect(chunks[0]?.metadata["page"]).toBe(2)
    expect(material).toContain("[hal. 2]")
    expect(sourcePageFromMaterial(
      "Rantai makanan di ekosistem sekolah terjadi pada makhluk hidup.",
      material
    )).toBe(2)
  })

  it("keeps a model page when that page is in the material", () => {
    const material = "[hal. 4]\nPerkalian pecahan\n\n[hal. 9]\nFotosintesis daun hijau"
    expect(sourcePageFromMaterial("Soal umum tanpa kata kunci.", material, 4)).toBe(4)
  })
})

const MATERIAL = [
  "[hal. 3]\nKondensasi terjadi ketika uap air mendingin di ketinggian dan berubah menjadi titik-titik air yang membentuk awan.",
  "[hal. 8]\nSimbiosis mutualisme menguntungkan kedua pihak. Lebah memperoleh nektar, sementara bunga terbantu penyerbukannya.",
  "[hal. 12]\nCermin cembung menyebarkan cahaya dan dipakai sebagai kaca spion kendaraan."
].join("\n\n")

const question = (text: string, extra: Record<string, unknown> = {}) =>
  ({
    _tag: "mcq_single",
    id: "q",
    examId: "e",
    number: 1,
    text,
    topic: null,
    difficulty: null,
    status: "accepted",
    validationStatus: null,
    validationReason: null,
    createdAt: "",
    options: { a: "Kondensasi", b: "Evaporasi", c: "Infiltrasi", d: "Presipitasi" },
    correct: "a",
    ...extra
  }) as unknown as Question

describe("minimum overlap for citations", () => {
  it("omits the citation when no words overlap", () => {
    expect(sourcePageFromMaterial("Siapakah presiden pertama Indonesia?", MATERIAL)).toBeUndefined()
  })

  it("omits the citation when only one incidental word overlaps", () => {
    expect(sourcePageFromMaterial("Berapa harga satu kendaraan roda empat di pasar induk Jakarta?", MATERIAL))
      .toBeUndefined()
  })

  it("does not treat numbers alone as support", () => {
    expect(sourcePageFromMaterial("25 + 100 = ...", "[hal. 25]\nHemat air 100 liter\n25")).toBeUndefined()
  })

  it("matches other forms of the same word", () => {
    expect(sourcePageFromMaterial("Mengapa lebah membantu penyerbukan bunga?", MATERIAL)).toBe(8)
  })

  it("uses the correct answer as supporting evidence", () => {
    expect(citeQuestionSourcePage(question("Proses terbentuknya awan disebut ..."), MATERIAL).sourcePage).toBe(3)
  })

  it("drops a model page that is not in the material", () => {
    const cited = citeQuestionSourcePage(
      question("Siapakah presiden pertama Indonesia?", { sourcePage: 99 }),
      MATERIAL
    )
    expect(cited).not.toHaveProperty("sourcePage")
  })
})

describe("citations in combine mode", () => {
  const textbook = "## Bab 4: Air\nInfiltrasi adalah peresapan air hujan ke dalam tanah melalui pori-pori. " +
    "Uap air yang mendingin membentuk awan di langit."
  const combined = appendTeacherPdfMaterial(textbook, MATERIAL)

  it("omits the PDF page when the textbook supports the question better", () => {
    expect(sourcePageFromMaterial("Peresapan air hujan ke dalam tanah melalui pori disebut ...", combined))
      .toBeUndefined()
    expect(sourcePageFromMaterial("Apa yang dibentuk uap air di langit?", combined)).toBeUndefined()
  })

  it("cites the PDF page when the PDF supports the question better", () => {
    expect(sourcePageFromMaterial("Mengapa kaca spion memakai cermin cembung?", combined)).toBe(12)
  })
})
