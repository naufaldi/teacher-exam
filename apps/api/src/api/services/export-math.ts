import {
  formatMathFallbackPlain,
  type MathTextPart,
  parseMathText,
  repairMatematikaLatexInText
} from "@teacher-exam/shared"
import { Match } from "effect"
import katex from "katex"

function renderMath(value: string, displayMode: boolean): string | null {
  try {
    return katex.renderToString(value, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false
    })
  } catch {
    return null
  }
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
}

/** Server-side mirror of apps/web MathText: renders mixed text + `$...$` math to an HTML string. */
export function renderMathText(text: string): string {
  return parseMathText(repairMatematikaLatexInText(text)).map((part) => renderMathPart(part)).join("")
}

/** Renders one parsed text or math segment to escaped HTML. */
export function renderMathPart(part: MathTextPart): string {
  return Match.value(part).pipe(
    Match.tag("text", (p) => {
      const display = p.value.includes("$")
        ? formatMathFallbackPlain(p.value.replaceAll("$", ""))
        : p.value
      return escapeHtml(display)
    }),
    Match.tag("math", (p) => {
      const html = renderMath(p.value, p.displayMode)
      if (html !== null) return html
      return escapeHtml(formatMathFallbackPlain(p.value))
    }),
    Match.exhaustive
  )
}

const SYMBOLS: Readonly<Record<string, string>> = {
  cdot: "·",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  pm: "±",
  pi: "π",
  circ: "°",
  degree: "°",
  angle: "∠",
  triangle: "△",
  perp: "⊥",
  parallel: "∥",
  infty: "∞",
  to: "→",
  rightarrow: "→",
  ldots: "…",
  dots: "…",
  cdots: "…",
  quad: " ",
  qquad: " ",
  left: "",
  right: ""
}
const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻"
const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉₊₋"
const SCRIPT_SOURCE = "0123456789+-"

function group(value: string): string {
  const trimmed = value.trim()
  return /[\s+\-−×÷/]/.test(trimmed) ? `(${trimmed})` : trimmed
}

function script(value: string, alphabet: string, marker: string): string {
  const chars = [...value.trim()]
  if (chars.length > 0 && chars.every((char) => SCRIPT_SOURCE.includes(char))) {
    return chars.map((char) => alphabet[SCRIPT_SOURCE.indexOf(char)]).join("")
  }
  if (chars.join("") === "°") return "°"
  return `${marker}${group(value)}`
}

/** Converts LaTeX common in SD exams to readable Unicode text for DOCX. */
function latexToPlain(latex: string): string {
  let s = latex
    .replaceAll(/\\[dt]frac/g, "\\frac")
    .replaceAll(/\\(?:text|mathrm|mathbf|textbf|mathit|operatorname|boxed)\s*(?=\{)/g, "")
    .replaceAll(/\\([%&#_{}$])/g, "$1")
    .replaceAll(/\\[,;:! ]/g, " ")
    .replaceAll(/\\([a-zA-Z]+)/g, (match, name: string) => (Object.hasOwn(SYMBOLS, name) ? SYMBOLS[name] ?? "" : match))
  for (let previous = ""; previous !== s;) {
    previous = s
    s = s
      .replaceAll(
        /(\d?)\s*\\frac\{([^{}]*)\}\{([^{}]*)\}/g,
        (match, whole: string, num: string, den: string) =>
          `${whole === "" ? match.slice(0, match.indexOf("\\")) : `${whole} `}${group(num)}/${group(den)}`
      )
      .replaceAll(/\\sqrt\{([^{}]*)\}/g, (_, inner: string) => `√${group(inner)}`)
      .replaceAll(
        /([\^_])\{([^{}]*)\}/g,
        (_, marker: string, inner: string) => script(inner, marker === "^" ? SUPERSCRIPT : SUBSCRIPT, marker)
      )
      .replaceAll(/(?<!\\frac\{[^{}]*\}|\\frac|\\sqrt)\{([^{}]*)\}/g, "$1")
  }
  s = s
    .replaceAll(/\^([0-9a-zA-Z°])/g, (_, char: string) => script(char, SUPERSCRIPT, "^"))
    .replaceAll(/_([0-9a-zA-Z])/g, (_, char: string) => script(char, SUBSCRIPT, "_"))
    .replaceAll(/\s+/g, " ")
  return formatMathFallbackPlain(s)
}

/** Renders mixed text and `$...$` math as plain text. */
export function renderMathPlain(text: string): string {
  return parseMathText(repairMatematikaLatexInText(text)).map((part) => renderMathPartPlain(part)).join("")
}

/** Renders one parsed text or math segment as plain text. */
export function renderMathPartPlain(part: MathTextPart): string {
  return Match.value(part).pipe(
    Match.tag(
      "text",
      (p) =>
        p.value.includes("$")
          ? p.value.replaceAll(/\S*\$\S*/g, (word) => latexToPlain(word.replaceAll("$", "")))
          : p.value
    ),
    Match.tag("math", (p) => latexToPlain(p.value)),
    Match.exhaustive
  )
}
