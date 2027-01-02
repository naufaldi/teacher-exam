const STRING_FIELD_KEYS = ["option_a", "option_b", "option_c", "option_d", "text", "topic", "label"] as const

const UNQUOTED_RP_PATTERN = new RegExp(
  `("(?:${STRING_FIELD_KEYS.join("|")})":\\s*)(Rp[\\d.,]+)(?=\\s*[,}\\]])`,
  "g"
)

/**
 * Best-effort fix for common LLM JSON mistakes (unquoted Rupiah string values).
 */
export function repairAiJson(raw: string): string {
  return raw.replace(UNQUOTED_RP_PATTERN, "$1\"$2\"")
}

function unwrapArray(parsed: unknown, key: string, cause?: unknown): Array<unknown> {
  if (Array.isArray(parsed)) return parsed
  const wrapped = parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>)[key] : undefined
  if (Array.isArray(wrapped)) return wrapped
  throw new Error("AI returned non-array JSON", cause === undefined ? undefined : { cause })
}

/**
 * Parse AI JSON array output, bare or wrapped as `{ [key]: [...] }`; repair once on syntax failure.
 */
export function parseAiJsonArray(raw: string, key = "questions"): Array<unknown> {
  try {
    return unwrapArray(JSON.parse(raw), key)
  } catch (firstError) {
    const repaired = repairAiJson(raw)
    if (repaired === raw) {
      throw firstError
    }
    return unwrapArray(JSON.parse(repaired), key, firstError)
  }
}
