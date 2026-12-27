// Local stand-in for the OpenAI Responses API, so the rehearsal exercises the Worker's real provider
// path (URL, auth header, payload, JSON schema) without a paid call. It logs each request and answers
// exam_questions requests with five valid multiple-choice questions.
// Usage: node scripts/d1-rehearsal/fake-openai.mjs <port> <request-log.jsonl>
import { appendFileSync } from "node:fs"
import { createServer } from "node:http"

const [port, log] = process.argv.slice(2)

function questions(topic) {
  return Array.from({ length: 5 }, (_, index) => ({
    _tag: "mcq_single",
    number: index + 1,
    text: `Soal latihan ${topic} nomor ${index + 1}: berapa ${index + 1}/2 + ${index + 1}/2?`,
    topic,
    difficulty: "sedang",
    cognitive_level: "C2",
    option_a: String(index + 1),
    option_b: String(index + 2),
    option_c: String(index + 3),
    option_d: String(index + 4),
    correct_answer: "a"
  }))
}

createServer(async (request, response) => {
  let raw = ""
  for await (const chunk of request) raw += chunk
  const body = JSON.parse(raw || "{}")
  const schemaName = body.text?.format?.name
  appendFileSync(
    log,
    JSON.stringify({
      url: request.url,
      bearer: (request.headers.authorization ?? "").startsWith("Bearer "),
      model: body.model,
      schemaName
    }) + "\n"
  )
  const text = schemaName === "exam_questions"
    ? JSON.stringify({ questions: questions("Pecahan") })
    : "Pembahasan singkat."
  response.writeHead(200, { "content-type": "application/json" })
  response.end(JSON.stringify({
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
  }))
}).listen(Number(port), "127.0.0.1")
