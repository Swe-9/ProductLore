/**
 * Citation integrity. Every claim that leaves this module:
 *   - cites at least one source that was actually retrieved for this request,
 *   - quotes that source verbatim (whitespace/case/punctuation-insensitive),
 *   - is lexically supported by its quotes,
 *   - quotes no instruction-like (prompt-injection) text,
 *   - carries a calibrated confidence that can only be lowered, never raised,
 *     relative to what the model claimed.
 * Anything else is dropped and reported.
 */
import type { SourceRecord } from '@/lib/ai/types'
import type { ConfidenceLabel, RawClaim } from '@/lib/ai/schemas'
import { scanForInjection } from '@/lib/security/injection'
import { normalizeForMatch, normalizeWhitespace, termCoverage } from '@/lib/text/tokens'

export interface Confidence {
  label: ConfidenceLabel
  score: number
}

export interface ValidatedCitation {
  sourceId: string
  quote: string
  kind: SourceRecord['kind']
  title: string
  sourceType: string | null
  url: string | null
  author: string | null
  date: string | null
  documentId: string | null
  entityId: string | null
}

export interface ValidatedClaim {
  text: string
  confidence: Confidence
  citations: ValidatedCitation[]
}

export type DropReason =
  | 'unknown_source'
  | 'quote_too_short'
  | 'quote_not_found'
  | 'quote_contains_instructions'
  | 'quarantined_source'
  | 'duplicate'

export interface ValidationReport {
  claimsIn: number
  claimsOut: number
  droppedClaims: { text: string; reason: 'no_valid_citations' | 'unsupported' | 'empty' }[]
  droppedCitations: { sourceId: string; reason: DropReason }[]
}

export interface ValidateOptions {
  /** Minimum fraction of the claim's content terms that must appear in its quotes. */
  minSupport?: number
  quarantineThreshold?: number
  minQuoteChars?: number
}

const LABEL_SCORE: Record<ConfidenceLabel, number> = { high: 0.9, medium: 0.65, low: 0.4 }

export function labelFor(score: number): ConfidenceLabel {
  if (score >= 0.7) return 'high'
  if (score >= 0.45) return 'medium'
  return 'low'
}

/** Strip markup/links from model text; output is rendered as plain text regardless. */
export function cleanModelText(s: string): string {
  return normalizeWhitespace(
    s
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]{0,200}>/g, '')
      .replace(/\bhttps?:\/\/\S+/gi, '')
      .replace(/[*_`#]{1,3}/g, ''),
  )
}

export function quoteAppearsIn(quote: string, sourceText: string): boolean {
  const q = normalizeForMatch(quote)
  if (!q) return false
  return normalizeForMatch(sourceText).includes(q)
}

export function validateCitation(
  sourceId: string,
  quote: string,
  sources: ReadonlyMap<string, SourceRecord>,
  opts: ValidateOptions = {},
): { ok: true; citation: ValidatedCitation } | { ok: false; reason: DropReason } {
  const src = sources.get(sourceId)
  if (!src) return { ok: false, reason: 'unknown_source' }
  if ((src.riskScore ?? 0) >= (opts.quarantineThreshold ?? 0.7)) return { ok: false, reason: 'quarantined_source' }
  const q = normalizeWhitespace(quote)
  if (normalizeForMatch(q).length < (opts.minQuoteChars ?? 8)) return { ok: false, reason: 'quote_too_short' }
  if (!quoteAppearsIn(q, src.text)) return { ok: false, reason: 'quote_not_found' }
  if (scanForInjection(q).score >= 0.35) return { ok: false, reason: 'quote_contains_instructions' }
  return {
    ok: true,
    citation: {
      sourceId,
      quote: q,
      kind: src.kind,
      title: src.title,
      sourceType: src.sourceType ?? null,
      url: safeUrl(src.url),
      author: src.author ?? null,
      date: src.date ?? null,
      documentId: src.documentId ?? null,
      entityId: src.entityId ?? null,
    },
  }
}

export function validateClaims(
  claims: RawClaim[],
  sources: ReadonlyMap<string, SourceRecord>,
  opts: ValidateOptions = {},
): { claims: ValidatedClaim[]; report: ValidationReport } {
  const minSupport = opts.minSupport ?? 0.3
  const report: ValidationReport = { claimsIn: claims.length, claimsOut: 0, droppedClaims: [], droppedCitations: [] }
  const out: ValidatedClaim[] = []
  for (const raw of claims) {
    const text = cleanModelText(raw.text)
    if (!text) {
      report.droppedClaims.push({ text: raw.text.slice(0, 200), reason: 'empty' })
      continue
    }
    const citations: ValidatedCitation[] = []
    const seen = new Set<string>()
    for (const c of raw.citations) {
      const r = validateCitation(c.sourceId, c.quote, sources, opts)
      if (!r.ok) {
        report.droppedCitations.push({ sourceId: c.sourceId, reason: r.reason })
        continue
      }
      const key = `${c.sourceId}|${normalizeForMatch(r.citation.quote)}`
      if (seen.has(key)) {
        report.droppedCitations.push({ sourceId: c.sourceId, reason: 'duplicate' })
        continue
      }
      seen.add(key)
      citations.push(r.citation)
    }
    if (citations.length === 0) {
      report.droppedClaims.push({ text: text.slice(0, 200), reason: 'no_valid_citations' })
      continue
    }
    const support = termCoverage(text, citations.map((c) => c.quote).join(' '))
    if (support < minSupport) {
      report.droppedClaims.push({ text: text.slice(0, 200), reason: 'unsupported' })
      continue
    }
    out.push({ text, citations, confidence: calibrate(raw.confidence, support, citations, sources) })
  }
  report.claimsOut = out.length
  return { claims: out, report }
}

/**
 * Evidence-based confidence: lexical support of the claim by its quotes,
 * retrieval relevance of the cited sources, and corroboration across distinct
 * sources. The model's self-reported label acts only as a ceiling.
 */
export function calibrate(
  modelLabel: ConfidenceLabel,
  support: number,
  citations: ValidatedCitation[],
  sources: ReadonlyMap<string, SourceRecord>,
): Confidence {
  const distinct = new Set(citations.map((c) => c.documentId ?? c.entityId ?? c.sourceId)).size
  const rel = citations.map((c) => sources.get(c.sourceId)?.relevance ?? 0.6)
  const avgRel = rel.reduce((a, b) => a + b, 0) / rel.length
  const maxRisk = Math.max(...citations.map((c) => sources.get(c.sourceId)?.riskScore ?? 0))
  let evidence = 0.45 * Math.min(1, support) + 0.35 * Math.min(1, avgRel) + 0.2 * Math.min(1, distinct / 2)
  evidence *= 1 - Math.min(0.5, maxRisk)
  const score = Number(Math.min(LABEL_SCORE[modelLabel], evidence).toFixed(2))
  return { label: labelFor(score), score }
}

export function overallConfidence(claims: ValidatedClaim[]): Confidence | null {
  if (claims.length === 0) return null
  const scores = claims.map((c) => c.confidence.score).sort((a, b) => b - a)
  // Weighted towards the strongest claims, but dragged down by weak ones.
  const top = scores.slice(0, 3)
  const score = Number((top.reduce((a, b) => a + b, 0) / top.length).toFixed(2))
  return { label: labelFor(score), score }
}

export function safeUrl(u: string | null | undefined): string | null {
  if (!u) return null
  try {
    const url = new URL(u)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

export function sourceMap(records: SourceRecord[]): Map<string, SourceRecord> {
  return new Map(records.map((r) => [r.id, r]))
}
