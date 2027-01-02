import { Buffer } from "node:buffer"
import { createServer, type Server, type ServerResponse } from "node:http"

type Json = Record<string, any>
type QuestionType = "mcq_single" | "mcq_multi" | "true_false"

interface Slot {
  number: number
  type: QuestionType
  topic: string
  difficulty: string
  level: string
  seed: number
  input: Json | undefined
}

export interface FakeAiCall {
  kind: "questions" | "validation" | "structured" | "text"
  stream: boolean
  count: number
}

export interface FakeAi {
  calls: Array<FakeAiCall>
  close: () => Promise<void>
}

const LETTERS = ["a", "b", "c", "d"]
const NAMES = [
  "Rina",
  "Budi",
  "Sari",
  "Dimas",
  "Lestari",
  "Agus",
  "Wulan",
  "Fajar",
  "Intan",
  "Yusuf",
  "Citra",
  "Hendra"
]
const PLACES = ["perpustakaan", "kebun", "pasar", "pantai", "museum", "sawah", "stasiun", "balai desa", "sungai"]
const THINGS = ["buku harian", "layang-layang", "keranjang", "sepeda", "peta", "lentera", "payung", "jam dinding"]
const VERBS = ["menemukan", "meminjam", "merawat", "membawa", "memperbaiki", "menggambar", "menyiapkan"]
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)
const norm = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "")
const pick = <A>(list: ReadonlyArray<A>, index: number): A => list[index % list.length] as A

function field(source: Json | undefined, ...keys: Array<string>): any {
  if (source === undefined) return undefined
  const wanted = keys.map(norm)
  return Object.entries(source).find(([key]) => wanted.includes(norm(key)))?.[1]
}

function questionType(value: unknown): QuestionType | undefined {
  if (typeof value !== "string") return undefined
  const key = norm(value)
  if (/multi|kompleks|complex/.test(key)) return "mcq_multi"
  if (/truefalse|benarsalah/.test(key)) return "true_false"
  if (/single|pilihanganda|^mcq$|^pg$/.test(key)) return "mcq_single"
  return undefined
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) return content.map((part) => textOf(part)).join("\n")
  if (isObject(content)) return textOf(content["text"] ?? content["content"])
  return ""
}

function readPrompt(body: Json): { system: string; user: string } {
  const input = body["input"] ?? body["messages"] ?? ""
  const messages: Array<Json> = Array.isArray(input) ? input : [{ role: "user", content: input }]
  const isSystem = (message: Json) => message["role"] === "system" || message["role"] === "developer"
  const join = (list: Array<Json>) => list.map((message) => textOf(message)).join("\n")
  const system = [textOf(body["instructions"]), join(messages.filter((m) => isSystem(m)))].join("\n")
  return {
    system: system.replace(/--- (KORPUS|KUTIPAN)[^\n]*---[\s\S]*?--- AKHIR[^\n]*---/g, ""),
    user: join(messages.filter((m) => !isSystem(m)))
  }
}

/** Finds the JSON payload a prompt carries, whether it is the whole message, its tail or a single line. */
function embeddedJson(text: string): unknown {
  const trimmed = text.trim()
  const starts = [...trimmed.matchAll(/^[[{]/gm)].map((match) => match.index).reverse()
  const candidates = [trimmed, ...starts.map((start) => trimmed.slice(start)), ...trimmed.split("\n").reverse()]
  for (const candidate of candidates) {
    if (!/^[[{]/.test(candidate.trim())) continue
    try {
      return JSON.parse(candidate)
    } catch {
      continue
    }
  }
  return undefined
}

function expand<A>(counts: Array<[A, number]>): Array<A> {
  return counts.flatMap(([value, count]) => Array.from({ length: Math.max(0, Math.min(count, 100)) }, () => value))
}

function countsOf<A>(source: unknown, map: (key: string) => A | undefined): Array<A> {
  if (!isObject(source)) return []
  return expand(
    Object.entries(source).flatMap(([key, count]): Array<[A, number]> => {
      const value = map(key)
      return value !== undefined && typeof count === "number" ? [[value, count]] : []
    })
  )
}

function proseTypes(text: string): Array<QuestionType> {
  const pattern =
    /(\d+)\s*(?:soal|butir|questions?)?\s*(?:berjenis|tipe|jenis)?\s*\(?\s*(pilihan ganda kompleks|pilihan ganda|benar\s*[/ -]?\s*salah|mcq[_ ]single|mcq[_ ]multi|true[_ /]false)/gi
  return expand([...text.matchAll(pattern)].map((m) => [questionType(m[2]) ?? "mcq_single", Number(m[1])]))
}

function proseCount(text: string): number | undefined {
  const patterns = [
    /(?:total|tepat|exactly|jumlah soal:?|semua)\s+(\d+)\s*(?:soal|butir|objek|elemen|entri|questions?|items?)/i,
    /(\d+)\s*(?:soal|questions?|entri)\b/i
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (match) return Number(match[1])
  }
  return undefined
}

function topicList(value: unknown): Array<string> {
  if (Array.isArray(value)) {
    return value.map((
      topic
    ) => (isObject(topic) ? String(field(topic, "title", "name", "topic") ?? "") : String(topic)))
  }
  if (typeof value !== "string" || value === "") return []
  return value.split("\n").map((line) => line.replace(/^\d+\.\s*/, "").trim()).filter((line) => line !== "")
}

/** Derives one slot per requested item from the prompt's parameters, falling back to prose hints. */
function planSlots(system: string, user: string, seedBase: number): Array<Slot> {
  const payload = embeddedJson(user)
  const params: Json = isObject(payload) ? payload : {}
  const nested = Object.values(params)
  const list: Array<Json> = (Array.isArray(payload) ?
    payload :
    nested.find((v) => Array.isArray(v) && v.length > 0 && v.every((item) => isObject(item))) ?? []).filter((
      item: unknown
    ) => isObject(item))
  const original = nested.find((v) => isObject(v) && typeof field(v, "text", "stem") === "string")

  const composed = [params, ...nested].map((v) => countsOf(v, questionType)).find((types) => types.length > 0)
  const single = questionType(field(params, "type", "_tag", "tipe", "jenis_soal", "tipe_soal", "question_type")) ??
    questionType(field(original, "type", "_tag"))
  const types = composed ?? (single ? [single] : proseTypes(user).length > 0 ? proseTypes(user) : proseTypes(system))
  const difficulties = nested.flatMap((v) =>
    countsOf(v, (key) => (/^(mudah|sedang|sulit)$/.test(key) ? key : undefined))
  )
  const fixedDifficulty = field(params, "kesulitan", "difficulty") ?? field(original, "difficulty")
  const topics = topicList(field(params, "topik", "topics", "topic") ?? field(original, "topic"))
  const levels = field(params, "level_kognitif", "cognitive_levels", "cognitive_level")
  const levelList: Array<string> = Array.isArray(levels) && levels.length > 0
    ? levels
    : [typeof levels === "string" ? levels : "C2"]

  const numbers = field(params, "numbers", "nomor_soal", "missing_numbers", "nomor")
  const explicitNumbers: Array<number> = Array.isArray(numbers) ? numbers.filter((n) => typeof n === "number") : []
  const range = /(?:nomor|number|soal)[^\n]{0,30}?(?:dari\s+)?(\d+)\s*(?:sampai|hingga|s\.d\.|-|–|\.\.|to)\s*(\d+)/i
    .exec(
      `${user}\n${system}`
    )
  const start = Number(field(params, "start_number", "nomor_awal", "nomor_mulai", "start") ?? range?.[1] ?? 1)
  const declared = field(
    params,
    "jumlah_soal",
    "jumlah",
    "total_soal",
    "total",
    "count",
    "question_count",
    "num_questions"
  )
  const count = list.length || explicitNumbers.length || (typeof declared === "number" ? declared : 0) ||
    composed?.length || proseCount(user) || proseCount(system) || types.length || 5

  return Array.from({ length: Math.min(count, 100) }, (_, index) => {
    const item = list[index]
    const number = field(item, "number", "nomor")
    return {
      number: typeof number === "number" ? number : explicitNumbers[index] ?? start + index,
      type: questionType(field(item, "type", "_tag", "tipe", "jenis")) ?? types[index] ?? types[0] ?? "mcq_single",
      topic: topicList(field(item, "topic", "topik"))[0] ?? (topics.length > 0 ? pick(topics, index) : "Materi umum"),
      difficulty: field(item, "difficulty", "kesulitan") || difficulties[index] ||
        (typeof fixedDifficulty === "string" ? fixedDifficulty : "sedang"),
      level: field(item, "cognitive_level", "level_kognitif") ?? pick(levelList, index),
      seed: seedBase + index,
      input: item !== undefined && typeof field(item, "text", "stem") === "string" ? item : undefined
    }
  })
}

function story(seed: number): string {
  const lap = Math.floor(seed / NAMES.length)
  return `${pick(NAMES, seed)} ${pick(VERBS, seed + lap)} ${pick(THINGS, seed * 3 + lap)} di ${
    pick(PLACES, seed + lap * 2)
  }`
}

/** Builds a canonical question whose key follows from its stem, with balanced answer positions. */
function makeQuestion(slot: Slot): Json {
  const { seed } = slot
  const base = {
    _tag: slot.type,
    number: slot.number,
    topic: slot.topic,
    difficulty: slot.difficulty,
    cognitive_level: slot.level
  }
  const name = pick(NAMES, seed)
  const other = pick(NAMES, seed + 5)
  const place = pick(PLACES, seed + Math.floor(seed / NAMES.length) * 2)
  const elsewhere = pick(PLACES, seed + Math.floor(seed / NAMES.length) * 2 + 4)
  const lead = `${story(seed)} (kisah ${seed + 1}).`
  if (slot.type === "true_false") {
    return {
      ...base,
      text: `${lead} Tentukan apakah pernyataan berikut benar atau salah.`,
      statements: [
        { text: `${name} berada di ${place}.`, answer: "B" },
        { text: `${name} berada di ${elsewhere}.`, answer: "S" },
        { text: `Tokoh dalam kalimat itu bernama ${name}.`, answer: "B" }
      ]
    }
  }
  const multi = slot.type === "mcq_multi"
  const right = multi ? [name, other] : [name]
  const wrong = [1, 2, 3].map((offset) => pick(NAMES, seed + offset))
  const order = LETTERS.map((_, i) => (i + seed) % 4)
  const values = [...right, ...wrong]
  const options = Object.fromEntries(LETTERS.map((letter, i) => [`option_${letter}`, values[order[i] ?? 0]]))
  const keys = LETTERS.filter((_, i) => (order[i] ?? 0) < right.length)
  return multi
    ? {
      ...base,
      text: `Pilih dua jawaban yang benar! ${lead} ${other} menemaninya. Siapa saja tokoh dalam cerita itu?`,
      ...options,
      correct_answers: keys
    }
    : { ...base, text: `${lead} Siapa tokoh dalam kalimat itu?`, ...options, correct_answer: keys[0] }
}

const ALIASES: Record<string, Array<string>> = {
  type: ["_tag"],
  kind: ["_tag"],
  tag: ["_tag"],
  nomor: ["number"],
  stem: ["text"],
  question: ["text"],
  statement: ["text"],
  correct: ["correct_answer", "correct_answers", "answer"],
  answer: ["correct_answer", "correct_answers"],
  answers: ["correct_answers", "correct_answer"],
  key: ["correct_answer", "correct_answers"],
  istrue: ["answer"],
  iscorrect: ["answer"]
}

function hintFor(hint: Json | undefined, key: string): any {
  const direct = field(hint, key)
  if (direct !== undefined) return direct
  for (const alias of ALIASES[norm(key)] ?? []) {
    const value = field(hint, alias)
    if (value !== undefined) return value
  }
  return undefined
}

function resolve(root: Json, schema: Json | undefined): Json {
  if (!isObject(schema)) return {}
  const ref = schema["$ref"]
  if (typeof ref === "string") {
    return resolve(root, ref.split("/").slice(1).reduce((node: any, part) => node?.[part], root))
  }
  if (Array.isArray(schema["allOf"])) {
    return schema["allOf"].map((part: Json) => resolve(root, part)).reduce(
      (all: Json, part: Json) => ({
        ...all,
        ...part,
        properties: { ...all["properties"], ...part["properties"] },
        required: [...(all["required"] ?? []), ...(part["required"] ?? [])]
      }),
      {}
    )
  }
  return schema
}

function literals(schema: Json): Array<unknown> | undefined {
  return "const" in schema ? [schema["const"]] : schema["enum"]
}

function branchType(root: Json, branch: Json): QuestionType | undefined {
  const props: Json = branch["properties"] ?? {}
  for (const prop of Object.values(props)) {
    const values = literals(resolve(root, prop))
    if (values?.length === 1 && questionType(values[0])) return questionType(values[0])
  }
  return undefined
}

function chooseBranch(root: Json, branches: Array<Json>, hint: any, key: string): Json | null {
  const all = branches.map((branch) => resolve(root, branch))
  const usable = all.filter((branch) => branch["type"] !== "null")
  if (usable.length < all.length && (hint === undefined || hint === null) && key !== "") return null
  const wanted = isObject(hint) ? questionType(hint["_tag"]) : undefined
  return usable.find((branch) => wanted !== undefined && branchType(root, branch) === wanted) ??
    usable.find((branch) => literals(branch)?.includes(hint)) ??
    usable.find((branch) => (Array.isArray(hint) ? branch["type"] === "array" : branch["type"] === typeof hint)) ??
    usable[0] ?? {}
}

function coerce(value: any, type: string | undefined, allowed: Array<unknown> | undefined): unknown {
  if (allowed !== undefined) {
    const scalar = Array.isArray(value) ? value[0] : value
    const match = allowed.find((option) => String(option).toLowerCase() === String(scalar).toLowerCase())
    return match ?? allowed.find((option) => /^(valid|ok|pass|correct|match)/i.test(String(option))) ?? allowed[0]
  }
  if (type === "boolean") {
    if (typeof value === "boolean") return value
    return typeof value === "string" ? /^(b|true|benar)$/i.test(value) : true
  }
  if (type === "integer" || type === "number") return typeof value === "number" ? value : undefined
  if (type === "string") {
    if (Array.isArray(value)) return value.join(", ")
    return typeof value === "string" && value !== "" ? value : undefined
  }
  return undefined
}

function optionsHint(hint: Json | undefined): Array<string> | undefined {
  const options = LETTERS.map((letter) => hint?.[`option_${letter}`])
  return options.every((option) => typeof option === "string") ? options : undefined
}

/** Fills any JSON schema, preferring hinted values and the planned slots for the outermost list. */
function fill(root: Json, raw: Json, hint: any, slots: Array<Slot> | undefined, key = ""): unknown {
  const schema = resolve(root, raw)
  const branches = schema["anyOf"] ?? schema["oneOf"]
  if (Array.isArray(branches)) {
    const branch = chooseBranch(root, branches, hint, key)
    return branch === null ? null : fill(root, branch, hint, slots, key)
  }
  const types: Array<string> = [schema["type"] ?? (schema["properties"] ? "object" : undefined)].flat()
  const type = types.find((t) => t !== "null") ?? types[0]
  if (types.includes("null") && hint === undefined) return null
  const allowed = literals(schema)

  if (type === "object") {
    const required: Array<string> = schema["required"] ?? []
    const out: Json = {}
    for (const [name, prop] of Object.entries<Json>(schema["properties"] ?? {})) {
      let value = hintFor(hint, name)
      const options = optionsHint(hint)
      if (value === undefined && options && /^options?$|^pilihan$/.test(norm(name))) {
        const outer = resolve(root, prop)
        const target = chooseBranch(root, outer["anyOf"] ?? outer["oneOf"] ?? [outer], options, "") ?? outer
        const item = resolve(root, target["items"])
        value = target["type"] === "array"
          ? options.map((
            text,
            i
          ) => (item["properties"] ? { id: LETTERS[i], label: LETTERS[i], key: LETTERS[i], text } : text))
          : Object.fromEntries(options.map((text, i) => [LETTERS[i], text]))
      }
      if (value === undefined && !required.includes(name)) continue
      out[name] = fill(root, prop, value, slots, name)
    }
    return out
  }
  if (type === "array") {
    const item = resolve(root, schema["items"])
    const structured = item["properties"] !== undefined || item["anyOf"] !== undefined || item["oneOf"] !== undefined
    const clamp = (n: number) => Math.min(schema["maxItems"] ?? Infinity, Math.max(schema["minItems"] ?? 0, n))
    if (slots !== undefined && structured && !Array.isArray(hint)) {
      return Array.from({ length: clamp(slots.length) }, (_, i) => {
        const slot = slots[i] ?? { ...(slots[0] as Slot), number: i + 1, seed: i }
        return fill(root, item, slotHint(slot), undefined)
      })
    }
    const values: Array<any> = Array.isArray(hint) ? hint : hint === undefined ? [] : [hint]
    const pool = values.length > 0 ? values : literals(item) ?? []
    return Array.from(
      { length: clamp(values.length || Math.min(pool.length, 1) || 1) },
      (_, i) => fill(root, item, pool.length > 0 ? pick(pool, i) : undefined, undefined, key)
    )
  }
  const value = coerce(hint, type, allowed)
  if (value !== undefined) return value
  if (type === "integer" || type === "number") {
    return Math.min(schema["maximum"] ?? Infinity, Math.max(schema["minimum"] ?? 1, 1))
  }
  if (type === "null") return null
  return "Sesuai dengan materi yang dipilih."
}

function slotHint(slot: Slot): Json {
  const question = makeQuestion(slot)
  const input = slot.input
  const verdict = { status: "valid", verdict: "valid", reason: "Soal sesuai dengan materi kelas ini." }
  if (input === undefined) return { ...question, ...verdict }
  const known = input["correct"] ?? input["correctAnswer"] ?? input["answers"] ?? remembered.get(String(input["text"]))
  const solved: Json = { ...question, ...verdict, text: input["text"] }
  if (known !== undefined) {
    delete solved["correct_answer"]
    delete solved["correct_answers"]
    solved[Array.isArray(known) ? "correct_answers" : "correct_answer"] = known
  }
  return solved
}

const remembered = new Map<string, unknown>()

function remember(slots: Array<Slot>): Array<Json> {
  return slots.map((slot) => {
    const question = makeQuestion(slot)
    remembered.set(
      question["text"],
      question["correct_answer"] ?? question["correct_answers"] ?? question["statements"].map((s: Json) => s["answer"])
    )
    return question
  })
}

function discussion(slots: Array<Slot>): string {
  return slots.map((slot) => {
    const key = slot.input?.["correct"] ?? slot.input?.["answers"] ?? "A"
    const label = [key].flat().join(", ").toUpperCase()
    return `## ${slot.number}. Pembahasan soal ${slot.number}\n**Jawaban Benar: ${label}**\n\n**Penjelasan:**\nJawaban ini paling sesuai dengan isi soal.`
  }).join("\n\n---\n\n")
}

/** Answers one model request according to its schema, or to what its prompt asks for. */
function answer(body: Json, seedBase: number): { text: string; call: Omit<FakeAiCall, "stream"> } {
  const { system, user } = readPrompt(body)
  const format = body["text"]?.["format"] ?? body["response_format"]?.["json_schema"] ?? body["response_format"]
  const schema: Json | undefined = isObject(format?.["schema"]) ? format["schema"] : undefined
  const slots = planSlots(system, user, seedBase)
  const count = slots.length

  if (schema !== undefined) {
    const shape = JSON.stringify(schema)
    const kind = /mcq_|true_false|option_a|correct_answer/.test(shape) && slots[0]?.input === undefined
      ? "questions"
      : /needs_review|"valid"/.test(shape)
      ? "validation"
      : "structured"
    if (kind === "questions") remember(slots)
    const root = resolve(schema, schema)
    const single = branchType(schema, root) !== undefined || root["anyOf"] !== undefined
    const value = fill(schema, schema, single ? slotHint(slots[0] as Slot) : {}, slots)
    return { text: JSON.stringify(value), call: { kind, count } }
  }

  const hasInputs = slots[0]?.input !== undefined
  const wantsJson = format?.["type"] === "json_object" ||
    (hasInputs ? /(objek|object|array|output|kontrak)\s+json|json\s+(array|object|objek)/i : /json/i).test(system)
  const wrap = (name: string, items: Array<Json>) =>
    JSON.stringify(
      format?.["type"] === "json_object" || new RegExp(`\\{\\s*"${name}"\\s*:`).test(system) ? { [name]: items } : items
    )
  if (wantsJson && /needs_review/.test(system)) {
    const items = slots.map((slot) => ({ number: slot.number, status: "valid", reason: "Soal sesuai dengan materi." }))
    return { text: wrap("items", items), call: { kind: "validation", count } }
  }
  if (wantsJson && /mcq_single|mcq_multi|true_false|option_a|correct_answer/.test(`${system}\n${user}`)) {
    return { text: wrap("questions", remember(slots)), call: { kind: "questions", count } }
  }
  return { text: discussion(slots), call: { kind: "text", count } }
}

function chunks(text: string): Array<string> {
  const size = Math.max(1, Math.ceil(text.length / 4))
  return Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size))
}

function sendJson(response: ServerResponse, body: unknown): void {
  response.writeHead(200, { "content-type": "application/json" })
  response.end(JSON.stringify(body))
}

function sendResponses(response: ServerResponse, id: string, model: string, text: string, stream: boolean): void {
  const part = { type: "output_text", text, annotations: [] }
  const item = { id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content: [part] }
  const done = {
    id: `resp_${id}`,
    object: "response",
    created_at: 1_700_000_000,
    status: "completed",
    model,
    output: [item],
    output_text: text,
    error: null,
    incomplete_details: null,
    usage: {
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 100,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 200
    }
  }
  if (!stream) return sendJson(response, done)
  const pending = { ...done, status: "in_progress", output: [], output_text: "", usage: null }
  const at = { item_id: item.id, output_index: 0, content_index: 0 }
  const events: Array<Json> = [
    { type: "response.created", response: pending },
    { type: "response.in_progress", response: pending },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.content_part.added", ...at, part: { ...part, text: "" } },
    ...chunks(text).map((delta) => ({ type: "response.output_text.delta", ...at, delta })),
    { type: "response.output_text.done", ...at, text },
    { type: "response.content_part.done", ...at, part },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: done }
  ]
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
  events.forEach((event, sequence_number) =>
    response.write(`event: ${event["type"]}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`)
  )
  response.end()
}

function sendChat(response: ServerResponse, id: string, model: string, text: string, stream: boolean): void {
  const base = { id: `chatcmpl_${id}`, created: 1_700_000_000, model }
  const usage = { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 }
  if (!stream) {
    const choice = { index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }
    return sendJson(response, { ...base, object: "chat.completion", choices: [choice], usage })
  }
  const chunk = (delta: Json, finish_reason: string | null) =>
    `data: ${
      JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })
    }\n\n`
  response.writeHead(200, { "content-type": "text/event-stream" })
  response.write(chunk({ role: "assistant", content: "" }, null))
  for (const content of chunks(text)) response.write(chunk({ content }, null))
  response.end(`${chunk({}, "stop")}data: [DONE]\n\n`)
}

/** Starts a local stand-in for the OpenAI API that answers generation, validation and discussion prompts. */
export async function startFakeAi(port: number): Promise<FakeAi> {
  const calls: Array<FakeAiCall> = []
  let seed = 0
  const server: Server = createServer(async (request, response) => {
    const raw: Array<Buffer> = []
    for await (const chunk of request) raw.push(chunk as Buffer)
    const url = request.url ?? ""
    if (url.includes("/images")) return sendJson(response, { created: 1_700_000_000, data: [{ b64_json: PIXEL }] })
    if (request.method !== "POST") return sendJson(response, { object: "list", data: [] })
    const body: Json = JSON.parse(Buffer.concat(raw).toString("utf8") || "{}")
    if (url.endsWith("/embeddings")) {
      const inputs = [body["input"]].flat()
      const data = inputs.map((_, index) => ({ object: "embedding", index, embedding: [0.1, 0.2, 0.3] }))
      return sendJson(response, {
        object: "list",
        data,
        model: body["model"],
        usage: { prompt_tokens: 1, total_tokens: 1 }
      })
    }
    const { call, text } = answer(body, seed)
    if (call.kind === "questions") seed += call.count
    const stream = body["stream"] === true
    calls.push({ ...call, stream })
    const send = url.endsWith("/chat/completions") ? sendChat : sendResponses
    send(response, `e2e${calls.length}`, String(body["model"] ?? "fake"), text, stream)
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
