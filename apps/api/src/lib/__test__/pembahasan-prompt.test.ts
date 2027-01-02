import { expect, it } from "vitest"
import { buildPembahasanPrompt, type PembahasanQuestion } from "../pembahasan-prompt"

const typed = { number: 2, text: "Apa ide pokok?", topic: null, difficulty: "sedang" }
const options = { a: "Data", b: "Cerita", c: "Contoh", d: "Judul" }
const mixed: Array<PembahasanQuestion> = [
  { ...typed, _tag: "mcq_single", number: 1, text: "Bacalah teks berikut!", options, correct: "b" },
  { ...typed, _tag: "mcq_single", options, correct: "b", figure: { type: "circle", radius: 7 } },
  { ...typed, _tag: "mcq_multi", number: 3, options, correct: ["a", "c"] },
  {
    ...typed,
    _tag: "true_false",
    number: 4,
    statements: [{ text: "satu", answer: true }, { text: "dua", answer: false }, { text: "tiga", answer: true }]
  }
]
const build = (subject = "Bahasa Indonesia", grade = 6, questions: Array<PembahasanQuestion> = mixed.slice(0, 1)) =>
  buildPembahasanPrompt({ exam: { subject, grade, examType: "tka" }, questions })

it("asks for a printable student sheet and keeps question data out of the system message", () => {
  const { system } = build("Bahasa Indonesia", 6, mixed)
  expect(system.match(/^# \w+/gm)).toEqual(
    [
      "# Peran",
      "# Personality",
      "# Tujuan",
      "# Kriteria",
      "# Kelengkapan",
      "# Format",
      "# Output",
      "# Verifikasi",
      "# Aturan"
    ]
  )
  expect(system).toMatch(/kelas 6.*Bahasa Indonesia \(TKA\).*dicetak/)
  expect(system).toContain("(4 soal)")
  expect(system).toMatch(
    /Jawaban Benar:[\s\S]*\*\*Langkah:\*\*[\s\S]*\*\*Penjelasan:\*\*[\s\S]*\*\*Opsi Lain:\*\*[\s\S]*\*\*Tip:\*\*/
  )
  expect(system).toMatch(/A, C[\s\S]*B, S, B[\s\S]*true_false.*lewati.*Opsi Lain/)
  expect(system).toContain("`figure`")
  expect(system).not.toMatch(/Bacalah|kakak|### Untuk Guru|\*\*(Untuk Guru|Catatan Guru|Strategi Mengajar)\*\*/)
  expect(() => build("IPAS", 6, [])).toThrow(/must not be empty/)
})

it("serializes every question shape", () => {
  const sent = JSON.parse(build("Bahasa Indonesia", 6, mixed).user)
  expect(sent).toEqual([
    { ...typed, number: 1, type: "mcq_single", text: "Bacalah teks berikut!", topic: "", options, correct: "b" },
    { ...typed, type: "mcq_single", topic: "", figure: { type: "circle", radius: 7 }, options, correct: "b" },
    { ...typed, type: "mcq_multi", number: 3, topic: "", options, correct: ["a", "c"] },
    {
      ...typed,
      type: "true_false",
      number: 4,
      topic: "",
      statements: ["satu", "dua", "tiga"],
      answers: ["B", "S", "B"]
    }
  ])
})

it.each([[5, "2–3 langkah"], [6, "3–5 langkah"]])("adapts depth to grade %i", (grade, depth) => {
  expect(build("IPAS", grade).system).toContain(depth)
})

it.each([
  ["Bahasa Indonesia", "Aturan Bahasa Indonesia:", /ide pokok.*bukti di teks/],
  ["Pendidikan Pancasila", "Aturan Pendidikan Pancasila:", /nilai Pancasila/],
  ["IPAS", "Aturan IPAS:", /sebab-akibat/],
  ["Bahasa Inggris", "Aturan Bahasa Inggris:", /instruksi Inggris[\s\S]*tulis dalam Bahasa Indonesia/],
  ["matematika", "Aturan Matematika:", /perhitungan bertahap[\s\S]*\$inline\$/],
  ["Seni Budaya", "Aturan umum mata pelajaran Seni Budaya:", /pahami topik.*cari bukti[\s\S]*field `topic`/]
])("uses only the rules for %s", (subject, heading, rule) => {
  const { system } = build(subject)
  expect(system.match(/^Aturan (?!bahasa|kedalaman).*:$/gm)).toEqual([heading])
  expect(system).toMatch(rule)
})
