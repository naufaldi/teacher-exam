import { act, fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { apiError, deferred, fill, offline, sequence } from "../../__test__/render-route.js"
import {
  CATALOG,
  CONFIG,
  dialog,
  flush,
  FROM_SAVED,
  GENERATE,
  generate,
  generateButton,
  generated,
  openGenerate,
  openSelect,
  pick,
  pickTopic,
  press,
  rateLimited,
  SAVED,
  saved,
  sidebar,
  STREAM,
  subject,
  teacher,
  TOPIC,
  TOPIC_2,
  topicPicker,
  topicQuery,
  TOPICS,
  topics
} from "./generate/setup.js"

const GRADED = [
  subject("matematika", "rrrrss"),
  subject("bahasa_indonesia", "rrrmrr"),
  subject("pendidikan_pancasila", "rrmrrr"),
  subject("ipas", "ddrrrr"),
  subject("bahasa_inggris", "mmrrrr", true)
]
const DEFAULTS = {
  sourceMode: "default",
  difficulty: "campuran",
  reviewMode: "fast",
  examType: "formatif",
  totalSoal: 20,
  composition: { mcqSingle: 20, mcqMulti: 0, trueFalse: 0 },
  asyncJob: false
}
const composition = () =>
  ["PG Pilihan Tunggal", "PG Pilihan Jamak", "Benar/Salah"].map((label) =>
    Number((screen.getByLabelText(label) as HTMLInputElement).value)
  )

describe("Generate route", () => {
  it.each([
    [1, "Fase A (Kelas 1–2)", "IPAS — Tidak tersedia", "Bahasa Indonesia", "bahasa_indonesia"],
    [4, "Fase B (Kelas 3–4)", "Bahasa Indonesia — Belum tersedia", "IPAS", "ipas"],
    [5, "Fase C (Kelas 5–6)", "Matematika — Sedang dipersiapkan", "Pendidikan Pancasila", "pendidikan_pancasila"],
    [6, "Fase C (Kelas 5–6)", "Matematika — Sedang dipersiapkan", "Bahasa Inggris (Opsional)", "bahasa_inggris"]
  ])("generates for Kelas %i from its available subjects (#171, #172)", async (grade, phase, blocked, label, key) => {
    const view = await openGenerate({
      [CATALOG]: GRADED,
      [TOPICS]: (call: Parameters<typeof topicQuery>[0]) => topics(`Bab ${topicQuery(call)}`)
    }, teacher(grade))
    expect(screen.getByText(phase)).toBeInTheDocument()
    const list = openSelect("Mata Pelajaran")
    const options = within(list)
    const unavailable = options.getByRole("option", { name: blocked })
    expect(unavailable).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(unavailable)
    expect(list.querySelector("[role=option]")).toHaveTextContent("Bahasa Indonesia")
    await press(options.getByText(label))
    const topic = `Bab ${key}-${grade}`
    await pickTopic(topic)
    expect(await generate(view)).toEqual({ ...DEFAULTS, subject: key, grade, topics: [topic] })
    expect(dialog()).toHaveTextContent(`CP ${phase.slice(0, 6)}`)
  })

  it("asks for a class and a topic, and clears topics when the class changes (#169)", async () => {
    await openGenerate({ [CATALOG]: GRADED })
    expect(screen.getByRole("progressbar", { name: "Ringkasan Konfigurasi" })).toBeInTheDocument()
    expect(within(sidebar()).queryByText("BI")).toBeNull()
    expect(topicPicker()).toHaveTextContent("Pilih kelas dulu")
    expect(screen.queryByLabelText("Pilih file PDF")).toBeNull()
    expect(openSelect("Kelas").querySelectorAll("[role=option]")).toHaveLength(6)
    await press("Kelas 6 SD")
    expect(generateButton()).toBeDisabled()
    expect(screen.getByText("Pilih bab dulu.")).toBeInTheDocument()

    await pick("Mata Pelajaran", "Pendidikan Pancasila")
    await pickTopic()
    await pick("Kelas", "Kelas 1 SD")
    expect(screen.queryByLabelText(`Hapus topik: ${TOPIC}`)).toBeNull()
    expect(screen.getByLabelText("Mata Pelajaran")).toHaveTextContent("Pendidikan Pancasila")
  })

  it("falls back to the first ready subject when the chosen one is unavailable", async () => {
    await openGenerate({ [CATALOG]: GRADED }, teacher(5, "matematika"))
    expect(screen.getByLabelText("Mata Pelajaran")).toHaveTextContent("Bahasa Indonesia")
  })

  it("validates the settings and submits every choice", async () => {
    const view = await openGenerate({}, teacher())
    const list = within(openSelect("Pilih topik"))
    fireEvent.click(list.getByText(TOPIC))
    fireEvent.click(list.getByText("Lainnya (ketik sendiri)..."))
    fireEvent.change(screen.getByPlaceholderText("Ketik topik kustom..."), { target: { value: " Kebun " } })
    expect(screen.getByLabelText("Jumlah Soal")).toHaveValue(20)
    expect(screen.queryByLabelText("PG Pilihan Tunggal")).toBeNull()

    fireEvent.click(screen.getByText("UAS"))
    expect(screen.getByLabelText("Jumlah Soal")).toHaveValue(25)
    fireEvent.click(screen.getByText(/Atur komposisi/))
    expect(composition()).toEqual([15, 5, 5])
    fill("Jumlah Soal", "3")
    expect(screen.getByText("Minimum 5 soal")).toBeInTheDocument()
    fill("Jumlah Soal", "51")
    expect(screen.getByText("Maksimum 50 soal")).toBeInTheDocument()
    fill("Jumlah Soal", "50")
    expect(composition()).toEqual([30, 10, 10])
    fill("PG Pilihan Tunggal", "20")
    expect(screen.getByText("Total harus sama dengan 50")).toBeInTheDocument()
    expect(generateButton()).toBeDisabled()
    fill("PG Pilihan Jamak", "15")
    fill("Benar/Salah", "15")

    await pick("Tingkat Kesulitan", "Sulit")
    fireEvent.click(screen.getByText("Detail"))
    expect(screen.getByLabelText("Cek kunci jawaban")).toHaveValue("off")
    fill("Cek kunci jawaban", "sampled")
    fill(/Fokus \/ Tujuan Guru/, "Latihan")
    fireEvent.click(screen.getByLabelText(`Tambahkan template: Fokus pada: ${TOPIC}`))
    fill(/Contoh Soal/, " Apa itu akar? ")

    expect(await generate(view)).toEqual({
      sourceMode: "default",
      subject: "bahasa_indonesia",
      grade: 5,
      difficulty: "sulit",
      topics: [TOPIC, "Kebun"],
      reviewMode: "slow",
      answerKeyCheck: "sampled",
      examType: "sas",
      totalSoal: 50,
      composition: { mcqSingle: 20, mcqMulti: 15, trueFalse: 15 },
      asyncJob: false,
      classContext: `Latihan\nFokus pada: ${TOPIC}.`,
      exampleQuestions: "Apa itu akar?"
    })
    expect(dialog()).toHaveTextContent("Menyiapkan halaman review...")
    await flush(400)
    expect(dialog()).toBeInTheDocument()
    expect(view.location().pathname).toBe("/generate")
    await flush(100)
    expect(view.location()).toMatchObject({
      pathname: "/review",
      search: { examId: "exam-1", mode: "slow", from: "generate" }
    })
  })

  it("follows an asynchronous job until it finishes", async () => {
    const stream = (questionsCount: number, done = false) => ({
      status: done ? "completed" : "running",
      questionsCount,
      targetCount: 12,
      questions: [],
      done
    })
    const view = await openGenerate({
      [GENERATE]: { examId: "exam-1", jobId: "job-1" },
      [STREAM]: sequence(stream(6), stream(12, true))
    }, { search: FROM_SAVED })
    await generate(view)
    expect(dialog()).toHaveTextContent("Soal 6 / 12 dibuat")
    expect(within(dialog()).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50")
    await flush(1000)
    expect(dialog()).toHaveTextContent("Menyiapkan halaman review...")
    await flush(450)
    expect(view.location().search).toMatchObject({ examId: "exam-1", mode: "slow" })
  })

  it("reports failures and retries", async () => {
    const limited = "Terlalu banyak permintaan. Coba lagi dalam 30 detik."
    const view = await openGenerate({
      [GENERATE]: sequence(apiError(502, "Expected 40 questions"), offline, apiError(401), rateLimited(30), generated)
    }, { search: FROM_SAVED })
    await generate(view)
    expect(dialog()).toHaveTextContent("Expected 40 questions")
    await press("Coba lagi")
    expect(dialog()).toHaveTextContent("Tidak dapat menghubungi server. Periksa koneksi Anda lalu coba lagi.")
    await press("Coba lagi")
    expect(dialog()).toHaveTextContent("Permintaan generate timeout")
    await press("Coba lagi")
    expect(dialog()).toHaveTextContent(limited)
    await press(within(dialog()).getAllByText("Tutup")[0]!)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByText(limited)).toBeInTheDocument()
    await press(screen.getByLabelText("Tutup pesan error"))
    expect(screen.queryByText(limited)).toBeNull()
    expect(view.location().pathname).toBe("/generate")
    await generate(view)
    await flush(450)
    expect(view.sent(GENERATE)).toHaveLength(5)
    expect(view.location().pathname).toBe("/review")
  })

  it.each([
    [{ [CATALOG]: deferred().handler }, "Memuat daftar materi siap generate..."],
    [{ [CATALOG]: apiError(500) }, "Daftar materi siap generate gagal dimuat."],
    [{ [CATALOG]: [subject("ipas", "ssssss")] }, /Belum ada mata pelajaran siap generate/],
    [{ [TOPICS]: apiError(500) }, "Daftar materi Bab gagal dimuat."],
    [{ [TOPICS]: [] }, "Materi belum tersedia untuk kelas ini."]
  ])("explains unavailable curriculum data: %#", async (api, message) => {
    await openGenerate(api, teacher())
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(generateButton()).toBeDisabled()
  })

  it("scales the composition of a template that only sets a total", async () => {
    const config = { ...CONFIG, totalSoal: 30, topics: [TOPIC_2] }
    const view = await openGenerate({ [SAVED]: saved({ ...config, composition: undefined }) }, { search: FROM_SAVED })
    expect(await generate(view)).toMatchObject({ ...config, composition: { mcqSingle: 22, mcqMulti: 5, trueFalse: 3 } })
  })

  it("keeps edits when the router recreates template state", async () => {
    const templateApply = { ...CONFIG, totalSoal: 15 }
    const { router } = await openGenerate()
    const visit = async (to: "/history" | "/generate") => {
      await act(() => router.navigate({ to, state: { templateApply: { ...templateApply } } as any }))
      await flush()
    }
    await visit("/history")
    await visit("/generate")
    expect(screen.getByLabelText("Jumlah Soal")).toHaveValue(15)
    fill("Jumlah Soal", "25")
    await visit("/generate")
    expect(screen.getByLabelText("Jumlah Soal")).toHaveValue(25)
  })
})
