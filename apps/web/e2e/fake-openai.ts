import { createServer, type ServerResponse } from "node:http"

type QuestionType = "mcq_single" | "mcq_multi" | "true_false"
type Slot = { nomor: number; jenis: QuestionType; kesulitan: string; topik: string }
type ExamParams = {
  topik: string
  level_kognitif?: Array<string>
  composition_soal?: Record<QuestionType, number>
  distribusi_kesulitan?: Record<string, number>
  rencana_soal?: Array<Slot>
  jenis_soal?: QuestionType
  kesulitan?: string
}
type PromptQuestion = { number: number; correct?: string | Array<string>; answers?: Array<string> }
type ResponsesRequest = {
  input: Array<{ role: string; content: Array<{ text?: string }> }>
  text?: { format?: { name?: string } }
  stream?: boolean
}

export interface FakeAiCall {
  kind: "questions" | "validation" | "discussion"
  stream: boolean
  count: number
}

export interface FakeAi {
  calls: Array<FakeAiCall>
  close: () => Promise<void>
}

const LETTERS = ["a", "b", "c", "d"]
const NAMES = ["Rina", "Budi", "Sari", "Dimas", "Lestari", "Agus", "Wulan", "Fajar"]
const PLACES = ["perpustakaan", "kebun", "pasar", "pantai", "museum", "sawah", "stasiun"]
const USAGE = { input_tokens: 100, output_tokens: 100, total_tokens: 200 }

const pick = <A>(list: ReadonlyArray<A>, index: number): A => list[index % list.length] as A
const expand = <K extends string>(counts: Partial<Record<K, number>> = {}) =>
  (Object.entries(counts) as Array<[K, number]>).flatMap(([key, n]) => Array.from({ length: n }, () => key))

/** Reads the requested slots from an exam, repair or replacement prompt. */
function planSlots(params: ExamParams): Array<Slot> {
  if (params.rencana_soal) return params.rencana_soal
  if (params.jenis_soal) {
    return [{ nomor: 1, jenis: params.jenis_soal, kesulitan: params.kesulitan || "sedang", topik: params.topik }]
  }
  const levels = expand(params.distribusi_kesulitan)
  const topics = params.topik.split("\n").map((topic) => topic.replace(/^\d+\. /, ""))
  return expand(params.composition_soal).map((jenis, i) => ({
    nomor: i + 1,
    jenis,
    kesulitan: levels[i] ?? "sedang",
    topik: pick(topics, i)
  }))
}

/** Builds a question that passes the quality checks, with its key rotating across positions. */
function makeQuestion(slot: Slot, seed: number, level: string) {
  const name = pick(NAMES, seed)
  const place = pick(PLACES, seed)
  const lead = `${name} bermain di ${place} (kisah ${seed + 1}).`
  const base = {
    _tag: slot.jenis,
    number: slot.nomor,
    topic: slot.topik,
    difficulty: slot.kesulitan,
    cognitive_level: level
  }
  if (slot.jenis === "true_false") {
    return {
      ...base,
      text: `${lead} Tentukan benar atau salah.`,
      statements: [
        { text: `${name} berada di ${place}.`, answer: "B" },
        { text: `${name} berada di ${pick(PLACES, seed + 3)}.`, answer: "S" },
        { text: `Tokoh dalam kalimat itu bernama ${name}.`, answer: "B" }
      ]
    }
  }
  const at = (offset: number) => pick(LETTERS, seed + offset)
  const options = Object.fromEntries([0, 1, 2, 3].map((offset) => [`option_${at(offset)}`, pick(NAMES, seed + offset)]))
  if (slot.jenis === "mcq_multi") {
    return {
      ...base,
      ...options,
      text: `${lead} ${pick(NAMES, seed + 2)} ikut bermain. Siapa saja yang bermain?`,
      correct_answers: [at(0), at(2)].sort()
    }
  }
  return { ...base, ...options, text: `${lead} Siapa tokoh dalam kalimat itu?`, correct_answer: at(0) }
}

function discussion(question: PromptQuestion): string {
  const key = [question.correct ?? question.answers ?? "a"].flat().join(", ").toUpperCase()
  return [
    `## ${question.number}. Pembahasan soal ${question.number}`,
    `**Jawaban Benar: ${key}**`,
    "",
    "**Penjelasan:**",
    `Jawaban soal ${question.number} sesuai dengan isi kalimat.`
  ].join("\n")
}

function promptText(body: ResponsesRequest, user: boolean): string {
  return body.input.filter((message) => (message.role === "user") === user)
    .flatMap((message) => message.content.map((part) => part.text ?? "")).join("\n")
}

/** Answers one request; each returned string is sent as its own chunk when streaming. */
function answer(
  body: ResponsesRequest,
  seed: number
): { kind: FakeAiCall["kind"]; parts: Array<string>; count: number } {
  const user = promptText(body, true)
  const schema = body.text?.format?.name
  if (schema === "exam_questions") {
    const params = JSON.parse(user.slice(user.indexOf("{"))) as ExamParams
    const level = params.level_kognitif?.[0] ?? "C2"
    const questions = planSlots(params).map((slot, i) => makeQuestion(slot, seed + i, level))
    return { kind: "questions", parts: [JSON.stringify({ questions })], count: questions.length }
  }
  const questions = JSON.parse(user) as Array<PromptQuestion>
  if (schema === "curriculum_validation") {
    const items = questions.map(({ number }) => ({ number, status: "valid", reason: "Soal sesuai dengan materi." }))
    return { kind: "validation", parts: [JSON.stringify({ items })], count: items.length }
  }
  const parts = questions.map((question, i) => (i > 0 ? "\n\n---\n\n" : "") + discussion(question))
  return { kind: "discussion", parts, count: parts.length }
}

function send(response: ServerResponse, parts: Array<string>, stream: boolean): void {
  const done = {
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: parts.join("") }] }],
    usage: USAGE
  }
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(done))
    return
  }
  response.writeHead(200, { "content-type": "text/event-stream" })
  const events = [
    ...parts.map((delta) => ({ type: "response.output_text.delta", delta })),
    { type: "response.completed", response: done }
  ]
  response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""))
}

/** Starts a local stand-in for the OpenAI Responses API that answers generation, validation and discussion prompts. */
export async function startFakeAi(port: number): Promise<FakeAi> {
  const calls: Array<FakeAiCall> = []
  let seed = 0
  const server = createServer(async (request, response) => {
    let raw = ""
    for await (const chunk of request.setEncoding("utf8")) raw += chunk
    try {
      const body = JSON.parse(raw) as ResponsesRequest
      const { count, kind, parts } = answer(body, seed)
      if (kind === "questions") seed += count
      const stream = body.stream === true
      calls.push({ kind, stream, count })
      send(response, parts, stream)
    } catch (error) {
      response.writeHead(422).end(String(error))
    }
  })
  await new Promise<void>((ok, fail) => server.once("error", fail).listen(port, "127.0.0.1", ok))
  return {
    calls,
    close: () =>
      new Promise((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      })
  }
}
