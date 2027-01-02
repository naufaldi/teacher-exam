import { type MathTextPart, parseMathText, repairMatematikaLatexInText } from "@teacher-exam/shared"

export type MarkdownSpan = {
  readonly part: MathTextPart
  readonly bold: boolean
  readonly italic: boolean
}

export type MarkdownBlock =
  | { readonly _tag: "heading"; readonly level: number; readonly spans: ReadonlyArray<MarkdownSpan> }
  | { readonly _tag: "paragraph"; readonly spans: ReadonlyArray<MarkdownSpan> }
  | {
    readonly _tag: "list"
    readonly ordered: boolean
    readonly start: number
    readonly items: ReadonlyArray<ReadonlyArray<MarkdownSpan>>
  }
  | { readonly _tag: "rule" }

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/
const INLINE =
  /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|(?<![\w*])\*(?![\s*])(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?![\s_])(.+?)(?<!\s)_(?!\w)/g
const PLACEHOLDER = /\uE000(\d+)\uE001/

type Style = { readonly bold: boolean; readonly italic: boolean }

function inlineSpans(source: string, math: ReadonlyArray<MathTextPart>, style: Style): Array<MarkdownSpan> {
  const literal = (value: string): Array<MarkdownSpan> =>
    value.split(PLACEHOLDER).flatMap((piece, index) => {
      const part: MathTextPart | undefined = index % 2 === 1
        ? math[Number(piece)]
        : piece === ""
        ? undefined
        : { _tag: "text", value: piece }
      return part === undefined ? [] : [{ part, ...style }]
    })
  const spans: Array<MarkdownSpan> = []
  const append = (more: ReadonlyArray<MarkdownSpan>) => {
    for (const span of more) spans.push(span)
  }
  let cursor = 0
  for (const match of source.matchAll(INLINE)) {
    append(literal(source.slice(cursor, match.index)))
    const bold = match[1] ?? match[2]
    const code = match[3]
    const italic = match[4] ?? match[5] ?? ""
    append(
      bold !== undefined
        ? inlineSpans(bold, math, { ...style, bold: true })
        : code !== undefined
        ? literal(code)
        : inlineSpans(italic, math, { ...style, italic: true })
    )
    cursor = match.index + match[0].length
  }
  append(literal(source.slice(cursor)))
  return spans
}

/**
 * Parses the markdown subset used in pembahasan (headings, lists, emphasis, rules, paragraphs).
 * Math segments are lifted out first so markdown syntax never splits them.
 */
export function parseMarkdown(markdown: string): Array<MarkdownBlock> {
  const math: Array<MathTextPart> = []
  const masked = parseMathText(repairMatematikaLatexInText(markdown.replaceAll(/[\uE000\uE001]/g, "")))
    .map((part) => {
      if (part._tag === "text") return part.value
      math.push(part)
      return `\uE000${math.length - 1}\uE001`
    })
    .join("")
  const spans = (value: string) =>
    inlineSpans(
      value.replaceAll(/!?\[([^\]]+)\]\([^)\s]*\)/g, "$1"),
      math,
      { bold: false, italic: false }
    )

  const blocks: Array<MarkdownBlock> = []
  let paragraph: Array<string> = []
  let list: { ordered: boolean; start: number; items: Array<string> } | null = null

  const flush = () => {
    if (paragraph.length > 0) blocks.push({ _tag: "paragraph", spans: spans(paragraph.join("\n")) })
    if (list !== null) {
      blocks.push({ _tag: "list", ordered: list.ordered, start: list.start, items: list.items.map((i) => spans(i)) })
    }
    paragraph = []
    list = null
  }

  for (const line of masked.split(/\r?\n/)) {
    const trimmed = line.trim()
    const heading = HEADING.exec(line)
    const bullet = BULLET.exec(line)
    const numbered = NUMBERED.exec(line)
    if (trimmed === "" || trimmed.startsWith("```")) {
      flush()
    } else if (heading !== null) {
      flush()
      blocks.push({ _tag: "heading", level: (heading[1] ?? "#").length, spans: spans(heading[2] ?? "") })
    } else if (RULE.test(line)) {
      flush()
      blocks.push({ _tag: "rule" })
    } else if (bullet !== null || numbered !== null) {
      const ordered = numbered !== null
      if (list === null || list.ordered !== ordered) {
        flush()
        list = { ordered, start: ordered ? Number(numbered[1]) : 1, items: [] }
      }
      list.items.push((numbered?.[2] ?? bullet?.[1] ?? "").trim())
    } else if (list !== null && /^\s/.test(line)) {
      list.items[list.items.length - 1] += `\n${trimmed}`
    } else {
      if (list !== null) flush()
      paragraph.push(trimmed.replace(/^>\s?/, ""))
    }
  }
  flush()
  return blocks
}
