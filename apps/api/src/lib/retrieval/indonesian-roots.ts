/**
 * Rule-based Indonesian stemmer by F. Z. Tala (2003), "A Study of Stemming Effects on Information
 * Retrieval in Bahasa Indonesia", with the rule order of Lucene's IndonesianStemmer.
 *
 * Two additions. The irregular "belajar"/"pelajar" rule also applies when a suffix follows ("pelajaran").
 * And me-/pe- drop a leading k, p or t ("tulis" -> "menulis"), and no rule can tell whether a letter
 * was dropped, so both readings are returned. Two words match when they share a reading.
 */
const VOWEL = /[aeiou]/
const DROPPED_LETTER: Readonly<Record<string, string>> = {
  meng: "k",
  peng: "k",
  men: "t",
  pen: "t",
  mem: "p",
  pem: "p"
}
const KAN_BLOCKED_BY = new Set(["ke", "peng", "pe"])
const AN_BLOCKED_BY = new Set(["di", "meng", "ter"])
const I_BLOCKED_BY = new Set(["ber", "ke", "peng"])

export function indonesianRoots(token: string): ReadonlyArray<string> {
  let word = token
  let syllables = token.match(/[aeiou]/g)?.length ?? 0
  let removedPrefix = ""
  let droppedLetter = ""

  function stripEnding(pattern: RegExp): boolean {
    if (syllables <= 2 || !pattern.test(word)) return false
    word = word.replace(pattern, "")
    syllables--
    return true
  }

  function stripFirstPrefix(): boolean {
    const prefix = syllables > 2
      ? /^(?:meng|meny(?=[aeiou])|men|mem|me|peng|peny|pen|pem|di|ter|ke)/.exec(word)?.[0]
      : undefined
    if (prefix === undefined) return false
    word = word.slice(prefix.length)
    syllables--
    removedPrefix = prefix.startsWith("me") ? "meng" : prefix.startsWith("pe") ? "peng" : prefix
    if (VOWEL.test(word.charAt(0))) {
      if (prefix.endsWith("ny")) word = `s${word}`
      droppedLetter = DROPPED_LETTER[prefix] ?? ""
    }
    return true
  }

  function stripSecondPrefix(): void {
    const prefix = syllables > 2
      ? /^(?:ber|bel(?=ajar)|be(?=[^aeiou]er)|per|pel(?=ajar)|pe)/.exec(word)?.[0]
      : undefined
    if (prefix === undefined) return
    word = word.slice(prefix.length)
    syllables--
    droppedLetter = ""
    if (prefix.startsWith("be")) removedPrefix = "ber"
    if (prefix === "pe") removedPrefix = "pe"
  }

  function stripSuffix(): boolean {
    if (!KAN_BLOCKED_BY.has(removedPrefix) && stripEnding(/kan$/)) return true
    if (!AN_BLOCKED_BY.has(removedPrefix) && stripEnding(/an$/)) return true
    return !I_BLOCKED_BY.has(removedPrefix) && stripEnding(/(?<!s)i$/)
  }

  stripEnding(/(?:kah|lah|pun)$/)
  stripEnding(/(?:ku|mu|nya)$/)
  if (stripFirstPrefix()) {
    if (stripSuffix()) stripSecondPrefix()
  } else {
    stripSecondPrefix()
    stripSuffix()
  }
  return droppedLetter === "" ? [word] : [word, `${droppedLetter}${word}`]
}
