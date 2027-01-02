import { figureForAnswer, type GeneratedQuestion, type TopicDiagramKind } from "@teacher-exam/shared"
import { generatedAnswer, generatedDiagramNeedsRetry } from "./ai-generate-mappers"

const TOPIC_KINDS: ReadonlyArray<{ kind: TopicDiagramKind; pattern: RegExp }> = [
  { kind: "fraction", pattern: /pecahan/i },
  { kind: "number_line", pattern: /garis bilangan/i },
  { kind: "bar_chart", pattern: /diagram batang|grafik batang/i }
]

function mentionsClock(text: string): boolean {
  const lower = text.toLowerCase()
  const at = lower.indexOf("pengukuran")
  if (at >= 0 && !lower.startsWith("pengukuran luas", at)) return true
  return /(?<![a-zà-ÿ])jam(?![a-zà-ÿ])/.test(lower)
}

function topicDiagramKinds(topics: ReadonlyArray<string>): ReadonlyArray<TopicDiagramKind> {
  const haystack = topics.join("\n")
  const kinds = TOPIC_KINDS.flatMap((row) => row.pattern.test(haystack) ? [row.kind] : [])
  if (mentionsClock(haystack)) return ["clock", ...kinds]
  return kinds
}

export function attachTopicDiagram(
  question: GeneratedQuestion,
  topics: ReadonlyArray<string>
): GeneratedQuestion {
  if (question.figure != null && !generatedDiagramNeedsRetry(question)) return question
  const diagram = generatedAnswer(question)
  const form = question.number % 2 === 0 ? "circle" as const : "bar" as const
  for (const kind of topicDiagramKinds([question.topic, ...topics])) {
    const figure = figureForAnswer(kind, diagram, form)
    if (figure !== null) return { ...question, figure }
  }
  return question
}
