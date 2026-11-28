/** Lightweight text utilities shared by retrieval, citation validation and the local provider. */

export const STOPWORDS = new Set(
  `a about above after again against all am an and any are as at be because been before being below between both but by
  can could did do does doing down during each few for from further had has have having he her here hers herself him himself
  his how i if in into is it its itself just me more most my myself no nor not of off on once only or other our ours ourselves
  out over own same she should so some such than that the their theirs them themselves then there these they this those through
  to too under until up very was we were what when where which while who whom why will with would you your yours yourself
  yourselves did didnt we're weve us also get got via per vs etc let lets make made x y z q
  decide decided decision decisions choose chose chosen pick picked go went do done thing things`
    .split(/\s+/)
    .filter(Boolean),
)

export function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Normalisation used for quote matching: case/punctuation/whitespace-insensitive. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\p{L}\p{N}%$.\-' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Very small suffix stemmer - enough to match "pricing"/"priced"/"prices". */
export function stem(word: string): string {
  let w = word
  for (const suf of ['ational', 'ization', 'ations', 'ation', 'ments', 'ment', 'ness', 'ings', 'ing', 'edly', 'ies', 'ied', 'ed', 'ly', 'es', 's']) {
    if (w.length - suf.length >= 3 && w.endsWith(suf)) {
      w = w.slice(0, -suf.length)
      if (suf === 'ies' || suf === 'ied') w += 'y'
      break
    }
  }
  // "approve"/"approved", "price"/"prices" -> same stem.
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1)
  return w
}

export function tokenize(s: string): string[] {
  return (s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+(?:[.'][\p{L}\p{N}]+)*%?/gu) ?? []).map((t) => t.replace(/'s$/, ''))
}

/** Content terms: tokenised, stop-words removed, stemmed, de-duplicated. */
export function contentTerms(s: string): string[] {
  const out = new Set<string>()
  for (const t of tokenize(s)) {
    if (t.length < 2 || STOPWORDS.has(t)) continue
    out.add(stem(t))
  }
  return [...out]
}

/** Fraction of `a`'s content terms that also appear in `b`. */
export function termCoverage(a: string, b: string): number {
  const ta = contentTerms(a)
  if (ta.length === 0) return 0
  const tb = new Set(contentTerms(b))
  return ta.filter((t) => tb.has(t)).length / ta.length
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`
}
