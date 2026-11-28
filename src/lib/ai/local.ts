/**
 * Deterministic, offline "LLM". It is purely extractive: every claim it
 * produces is a sentence (or structured record line) copied from a supplied
 * source, so it can never hallucinate. It powers the demo, local development
 * and CI, and acts as the fallback when no API key is configured. It also
 * goes through exactly the same validation pipeline as remote models.
 */
import type { z } from 'zod'
import { scanForInjection } from '@/lib/security/injection'
import { contentTerms, splitSentences, termCoverage } from '@/lib/text/tokens'
import type { AnswerOutput, BriefOutput, ContradictionOutput, RawClaim, RetroOutput, StructuredDecision } from './schemas'
import type { GenerateRequest, LLMProvider, SourceRecord } from './types'

const CAUSAL = /\b(because|since|due to|so that|in order to|rationale|reason|chose|decided|decision|trade-?off|instead of|rather than|drove|driven by|given that|we went with|we picked|tradeoff)\b/i
const POSITIVE = /\b(improv|increas|beat|exceed|success|worked|grew|lift|win|won|positive|better|faster|higher|reduced churn|ahead)\w*/i
const NEGATIVE = /\b(miss|declin|decreas|fail|drop|worse|lower|slower|churn|complain|regress|didn'?t|did not|below|short of|underperform|confus|negative|cancel)\w*/i
/** Negative / limiting polarity cues. Used symmetrically: a contradiction needs a polarity *mismatch*. */
const NEGATION = /\b(no longer|not|never|cannot|can'?t|isn'?t|aren'?t|don'?t|doesn'?t|didn'?t|won'?t|few|very few|rarely|seldom|hardly|stopped|dropped|declin\w*|decreas\w*|fell|fall(ing)?|lower than|less than|fewer|only \d+%?|minority|barely|miss\w*|reject\w*|abandon\w*|cancel\w*|switch\w* away|moving away|prefer\w* not|hard to|difficult to|unable)\b/i

const polarity = (s: string) => NEGATION.test(s)

interface Scored {
  source: SourceRecord
  sentence: string
  score: number
  /** Fraction of the query's content terms present in the sentence. */
  overlap: number
}

function sentencesOf(src: SourceRecord): string[] {
  return splitSentences(src.text)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((s) => s.length >= 25 && s.length <= 400 && scanForInjection(s).score < 0.35)
}

function claim(text: string, src: SourceRecord, quote: string, confidence: RawClaim['confidence']): RawClaim {
  return { text, confidence, citations: [{ sourceId: src.id, quote }] }
}

function rankSentences(query: string, sources: SourceRecord[], boost?: RegExp): Scored[] {
  const qTerms = contentTerms(query)
  if (qTerms.length === 0) return []
  const out: Scored[] = []
  for (const source of sources) {
    for (const sentence of sentencesOf(source)) {
      const sTerms = new Set(contentTerms(sentence))
      const overlap = qTerms.filter((t) => sTerms.has(t)).length / qTerms.length
      if (overlap === 0) continue
      let score = overlap * 0.7 + (source.relevance ?? 0.5) * 0.3
      if (boost && boost.test(sentence)) score += 0.15
      out.push({ source, sentence, score, overlap })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}

function labelFromScore(s: number): RawClaim['confidence'] {
  return s >= 0.75 ? 'high' : s >= 0.5 ? 'medium' : 'low'
}

export function localAnswer(input: { question: string; sources: SourceRecord[] }): AnswerOutput {
  const ranked = rankSentences(input.question, input.sources, CAUSAL)
  const qTerms = contentTerms(input.question).length
  // A sentence is only evidence if it covers at least half of the question's
  // topic terms (all of them for one-word topics) - a single shared word such
  // as "data" is not enough.
  const minOverlap = qTerms <= 1 ? 1 : 0.5
  const picked: Scored[] = []
  const usedSentences = new Set<string>()
  for (const r of ranked) {
    if (r.overlap < minOverlap) continue
    if (usedSentences.has(r.sentence)) continue
    // Prefer explanations; allow one non-causal context sentence.
    const causal = CAUSAL.test(r.sentence)
    if (!causal && (r.overlap < 0.75 || picked.filter((p) => !CAUSAL.test(p.sentence)).length >= 1)) continue
    picked.push(r)
    usedSentences.add(r.sentence)
    if (picked.length >= 4) break
  }
  if (picked.length === 0 || !picked.some((p) => CAUSAL.test(p.sentence) || p.score >= 0.6)) {
    return { status: 'insufficient_evidence', claims: [] }
  }
  return {
    status: 'answered',
    claims: picked.map((p) => claim(p.sentence, p.source, p.sentence, labelFromScore(p.score))),
  }
}

export function localContradictions(input: {
  assumptions: { id: string; statement: string; signals: string[] }[]
  sources: SourceRecord[]
}): ContradictionOutput {
  const verdicts: ContradictionOutput['verdicts'] = []
  for (const a of input.assumptions) {
    const statementNegative = polarity(a.statement)
    for (const src of input.sources) {
      let best: { sentence: string; conf: number; why: string } | null = null
      for (const sentence of sentencesOf(src)) {
        const sentenceNegative = polarity(sentence)
        // 1) Invalidation signal: the source reports what the signal describes.
        //    The signal's *distinctive* words (those not already in the
        //    assumption, e.g. "drops", "above", "immediately") must be present;
        //    sharing only the topic words is not evidence.
        const statementTerms = new Set(contentTerms(a.statement))
        const sentenceTerms = new Set(contentTerms(sentence))
        for (const sig of a.signals) {
          const cov = termCoverage(sig, sentence)
          const distinctive = contentTerms(sig).filter((t) => !statementTerms.has(t))
          const distinctiveCov = distinctive.length ? distinctive.filter((t) => sentenceTerms.has(t)).length / distinctive.length : 0
          if (distinctiveCov >= 0.8 && (cov >= 0.85 || (cov >= 0.6 && polarity(sig) === sentenceNegative))) {
            const conf = Math.min(0.95, 0.55 + cov * 0.4)
            if (!best || conf > best.conf) best = { sentence, conf, why: `Matches invalidation signal "${sig}".` }
          }
        }
        // 2) Same subject as a positively-stated assumption, with negative
        //    evidence ("missed", "fell", "only 38%"). Negatively-phrased
        //    assumptions are left to their explicit invalidation signals, since
        //    keyword polarity is too weak to judge them reliably.
        const topical = termCoverage(a.statement, sentence)
        if (topical >= 0.55 && !statementNegative && sentenceNegative) {
          const conf = Math.min(0.8, 0.35 + topical * 0.5)
          if (!best || conf > best.conf) best = { sentence, conf, why: 'Discusses the same subject with contrary evidence.' }
        }
      }
      if (best) {
        verdicts.push({
          assumptionId: a.id,
          sourceId: src.id,
          relation: 'contradicts',
          confidence: Number(best.conf.toFixed(2)),
          quote: best.sentence,
          explanation: best.why,
        })
      }
    }
  }
  return { verdicts }
}

export function localRetro(input: {
  experiment: { title: string; hypothesis: string }
  metrics: { record: SourceRecord; name: string; predicted: number; actual: number | null; direction: 'increase' | 'decrease'; unit: string }[]
  sources: SourceRecord[]
}): RetroOutput {
  const outcome: RawClaim[] = []
  for (const m of input.metrics) {
    if (m.actual === null) continue
    const hit = m.direction === 'increase' ? m.actual >= m.predicted : m.actual <= m.predicted
    const text = `${m.name}: predicted ${fmt(m.predicted, m.unit)}, actual ${fmt(m.actual, m.unit)} - ${hit ? 'met or beat the prediction' : 'missed the prediction'}.`
    outcome.push({ text, confidence: 'high', citations: [{ sourceId: m.record.id, quote: m.record.text }] })
  }
  const topic = `${input.experiment.title} ${input.experiment.hypothesis}`
  const ranked = rankSentences(topic, input.sources)
  const used = new Set<string>()
  const pick = (re: RegExp, n: number) => {
    const out: RawClaim[] = []
    for (const r of ranked) {
      if (out.length >= n) break
      if (used.has(r.sentence) || !re.test(r.sentence) || r.score < 0.15) continue
      used.add(r.sentence)
      out.push(claim(r.sentence, r.source, r.sentence, labelFromScore(r.score + 0.2)))
    }
    return out
  }
  const whatDidNot = pick(NEGATIVE, 3)
  const whatWorked = pick(POSITIVE, 3)
  const learnings = pick(/\b(learn|insight|takeaway|next time|we should|recommend|lesson|turns out|realized|signal)\w*/i, 3)
  const missed = outcome.filter((o) => o.text.includes('missed')).length
  const suggestions = [
    missed > 0 ? 'Revisit the assumptions behind the missed metrics before the next iteration.' : 'Consider scaling the change and monitoring for regression.',
    'Confirm the metric definitions and measurement windows with the data team before publishing.',
  ]
  return { outcome, whatWorked, whatDidNot, learnings, suggestions }
}

export function localBrief(input: { area: { name: string }; records: SourceRecord[] }): BriefOutput {
  const byDate = [...input.records].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  const summary: RawClaim[] = []
  for (const r of byDate.filter((x) => x.kind === 'decision' || x.kind === 'learning').slice(-6)) {
    const first = sentencesOf(r)[0] ?? splitSentences(r.text)[0]
    if (!first) continue
    const when = r.date ? `${r.date.slice(0, 10)}: ` : ''
    summary.push(claim(`${when}${first}`, r, first, r.kind === 'decision' ? 'high' : 'medium'))
  }
  const themes: RawClaim[] = []
  for (const r of byDate.filter((x) => x.kind === 'assumption').slice(0, 4)) {
    const first = splitSentences(r.text)[0]
    if (first) themes.push(claim(`Standing assumption - ${first}`, r, first, 'medium'))
  }
  for (const r of byDate.filter((x) => x.kind === 'source')) {
    if (themes.length >= 6) break
    const s = sentencesOf(r).find((x) => CAUSAL.test(x))
    if (s) themes.push(claim(s, r, s, 'low'))
  }
  const openQuestions = byDate
    .filter((x) => x.kind === 'assumption' && /at_risk|invalidated/.test(x.text))
    .map((x) => `Is this still true? ${splitSentences(x.text)[0] ?? x.title}`)
    .slice(0, 4)
  return { summary, themes, openQuestions }
}

function fmt(v: number, unit: string): string {
  const n = Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
  return unit === '%' ? `${n}%` : unit ? `${n} ${unit}` : n
}

export function metricRecordText(m: { name: string; unit: string; baseline: number | null; predicted: number; actual: number | null }): string {
  const parts = [`Metric ${m.name}.`]
  if (m.baseline !== null) parts.push(`Baseline ${fmt(m.baseline, m.unit)}.`)
  parts.push(`Predicted ${fmt(m.predicted, m.unit)}.`)
  parts.push(m.actual === null ? 'Actual not yet recorded.' : `Actual ${fmt(m.actual, m.unit)}.`)
  return parts.join(' ')
}

export class LocalProvider implements LLMProvider {
  readonly name = 'local'
  readonly model = 'productlore-extractive-v1'
  async generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>): Promise<z.infer<S>> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const input = req.input as any
    let out: unknown
    switch (req.task) {
      case 'answer':
        out = localAnswer(input)
        break
      case 'contradiction':
        out = localContradictions(input)
        break
      case 'retro':
        out = localRetro(input)
        break
      case 'brief':
        out = localBrief(input)
        break
      case 'structure_decision':
        out = localStructureDecision(input.text)
        break
      case 'suggest_signals':
        out = localSuggestSignals(input.statement)
        break
      case 'workspace_summary':
        out = localWorkspaceSummary(input)
        break
      case 'meeting_extract':
        out = localMeetingExtract(input.transcript)
        break
    }
    return req.schema.parse(out)
  }
}

// ---------------------------------------------------------------------------
// Offline structuring helpers (used when no external model is available).
// ---------------------------------------------------------------------------

const CHOICE_RE = /\b(decided|decide|chose|choose|going with|go with|we('| a)re going to|we will|we'll|picked|settled on|agreed|approved|ship|switch(ing)? to|move to|use)\b/i
const OPTION_RE = /\b(?:instead of|rather than|over|vs\.?|versus|considered|alternatives?(?: were| was| included)?|options?(?: were| included)?)\s+([^.;\n]+)/gi

function firstClause(s: string, max = 90): string {
  const t = s.replace(/^(we|i|team)\s+(have\s+)?(decided|chose|agreed|picked|settled on)\s+(to\s+)?/i, '').replace(/\s+(because|since|so that|as)\b.*$/i, '').trim()
  const out = t.charAt(0).toUpperCase() + t.slice(1)
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out.replace(/[.!]$/, '')
}

export function localStructureDecision(text: string): StructuredDecision {
  const clean = text.replace(/\s+/g, ' ').trim()
  const sentences = splitSentences(text.replace(/\r/g, '')).map((s) => s.replace(/^[-*•]\s*/, '').replace(/^[A-Z][\w .'-]{1,40}:\s+/, '').trim()).filter(Boolean)
  const choiceSentence = sentences.find((s) => CHOICE_RE.test(s)) ?? sentences[0] ?? clean
  const rationale = sentences
    .filter((s) => /\b(because|since|so that|due to|reason|given that|as it|which means)\b/i.test(s))
    .map((s) => (/\bbecause\b/i.test(s) ? s.slice(s.search(/\bbecause\b/i)) : s))
    .join(' ')
  const options = new Map<string, { title: string; pros: string; cons: string }>()
  for (const m of clean.matchAll(OPTION_RE)) {
    for (const part of m[1]!.split(/,|\bor\b|\band\b/)) {
      const t = part.trim().replace(/^(the|a|an)\s+/i, '').replace(/\s+(because|since)\b.*$/i, '')
      if (t.length >= 2 && t.length <= 80) options.set(t.toLowerCase(), { title: t.charAt(0).toUpperCase() + t.slice(1), pros: '', cons: '' })
    }
  }
  const choice = firstClause(choiceSentence, 300)
  if (choice && options.size > 0) options.set('__chosen', { title: firstClause(choiceSentence, 80), pros: '', cons: '' })
  const context = sentences.filter((s) => s !== choiceSentence && !rationale.includes(s)).join(' ').slice(0, 2000)
  const assumptions = sentences
    .filter((s) => /\b(assum|expect|should|will (?:likely|probably)?|believe|bet|hypothes)\w*/i.test(s) && s !== choiceSentence)
    .slice(0, 3)
  return {
    title: firstClause(choiceSentence),
    context,
    options: [...options.values()].slice(0, 8),
    choice,
    rationale: rationale.slice(0, 4000),
    assumptions,
  }
}

export function localSuggestSignals(statement: string): { signals: string[] } {
  const s = statement.replace(/[.!]$/, '').trim()
  const flips: [RegExp, string][] = [
    [/\bprefer\b/i, 'do not prefer'],
    [/\bwill not\b/i, 'will'],
    [/\bwill\b/i, 'will not'],
    [/\b(rarely|few|very few|seldom)\b/i, 'frequently'],
    [/\b(more likely)\b/i, 'not more likely'],
    [/\b(increase|grow|improve)s?\b/i, 'decline'],
    [/\b(decrease|reduce|drop)s?\b/i, 'increase'],
    [/\b(is|are)\b/i, '$1 not'],
  ]
  const signals: string[] = []
  for (const [re, rep] of flips) {
    if (re.test(s)) {
      signals.push(s.replace(re, rep).replace(/^./, (c) => c.toLowerCase()))
      break
    }
  }
  const pct = /(\d+(?:\.\d+)?)\s*%/.exec(s)
  if (pct) signals.push(`metric falls below ${pct[1]}%`)
  const subject = contentTerms(s).slice(0, 3).join(' ')
  if (subject) signals.push(`customers complain about ${subject}`)
  return { signals: signals.slice(0, 4) }
}


/** Deterministic dashboard brief from the stats the dashboard already shows. */
export function localWorkspaceSummary(input: {
  workspace: { name: string }
  stats: { decisions: number; assumptions: number; atRisk: number; invalidated: number; running: number; planned: number; completed: number; drafts: number; sources: number }
  records: SourceRecord[]
}) {
  const s = input.stats
  const latest = input.records.find((r) => r.kind === 'decision')
  const risk = input.records.find((r) => r.kind === 'assumption' && /at_risk|invalidated/.test(r.text))
  const running = input.records.find((r) => r.kind === 'experiment' && /running/.test(r.text))
  const win = input.records.find((r) => r.kind === 'experiment' && /completed/.test(r.text))
  const parts = [
    `${s.decisions} decisions are logged from ${s.sources} sources, with ${s.assumptions} live assumptions${s.atRisk ? `, ${s.atRisk} of them at risk` : ''}.`,
    s.running || s.planned ? `${s.running} experiment${s.running === 1 ? ' is' : 's are'} running and ${s.planned} planned; ${s.completed} completed.` : '',
    s.drafts ? `${s.drafts} AI draft${s.drafts === 1 ? ' is' : 's are'} waiting for review.` : '',
  ].filter(Boolean)
  const highlights = [
    win ? { kind: 'progress' as const, text: `Completed: ${win.title}`, sourceId: win.id } : null,
    risk ? { kind: 'risk' as const, text: `At risk: ${risk.title}`, sourceId: risk.id } : null,
    running ? { kind: 'next' as const, text: `In progress: ${running.title}`, sourceId: running.id } : null,
    latest ? { kind: 'next' as const, text: `Latest decision: ${latest.title}`, sourceId: latest.id } : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null)
  return {
    headline: s.atRisk ? `${input.workspace.name}: ${s.atRisk} assumption${s.atRisk === 1 ? '' : 's'} need attention` : `${input.workspace.name}: on track`,
    summary: parts.join(' ').slice(0, 700),
    highlights: highlights.slice(0, 4),
  }
}


/** Offline meeting extraction: sentence patterns for decisions, beliefs and action items. */
export function localMeetingExtract(transcript: string) {
  const lines = transcript.split(/\n+/).flatMap((l) => {
    const m = /^\s*([A-Z][\w .'-]{1,40}?)\s*(?:\([^)]*\))?:\s*(.+)$/.exec(l)
    const speaker = m ? m[1]!.trim() : ''
    const text = m ? m[2]! : l
    return splitSentences(text).map((s) => ({ speaker, s: s.trim() }))
  }).filter((x) => x.s.length >= 12 && scanForInjection(x.s).score < 0.35)
  const DEC = /\b(we decided|decided to|let's go with|we'll go with|agreed to|we agreed|we will ship|we chose|going with)\b/i
  const ASM = /\b(we assume|assuming|we believe|we think|should be enough|probably|likely|expect(?:ing)? that)\b/i
  const ACT = /\b(i'll|i will|will (?:send|write|draft|check|follow up|set up|build|ship|share|update|look into)|action item|todo|to-do|can you|please|by (?:monday|tuesday|wednesday|thursday|friday|tomorrow|next week|eod|end of))\b/i
  const tidy = (t: string) => {
    const v = t.replace(/^(so,?\s*|ok(ay)?,?\s*)/i, '').replace(DEC, '').trim().replace(/^to\s+/i, '')
    return (v.charAt(0).toUpperCase() + v.slice(1)).slice(0, 120)
  }
  const decisions = lines.filter((x) => DEC.test(x.s)).slice(0, 8).map((x) => ({ title: tidy(x.s) || x.s.slice(0, 120), choice: x.s.slice(0, 300), rationale: (/because (.+)$/i.exec(x.s)?.[1] ?? '').slice(0, 300), quote: x.s.slice(0, 300) }))
  const assumptions = lines.filter((x) => ASM.test(x.s) && !DEC.test(x.s)).slice(0, 8).map((x) => ({ statement: x.s.replace(/^(we assume|assuming|we believe|we think)( that)?\s*/i, '').replace(/^./, (ch) => ch.toUpperCase()).slice(0, 300), quote: x.s.slice(0, 300) }))
  const actionItems = lines.filter((x) => ACT.test(x.s)).slice(0, 15).map((x) => ({ title: x.s.replace(/^(i'll|i will)\s*/i, '').replace(/^./, (ch) => ch.toUpperCase()).slice(0, 150), owner: /^(i'll|i will)/i.test(x.s) ? x.speaker : '', due: (/by ((?:next )?(?:monday|tuesday|wednesday|thursday|friday|week|tomorrow|eod))/i.exec(x.s)?.[1] ?? ''), quote: x.s.slice(0, 300) }))
  const openQuestions = lines.filter((x) => /\?$/.test(x.s)).slice(0, 6).map((x) => x.s.slice(0, 280))
  const speakers = [...new Set(lines.map((x) => x.speaker).filter(Boolean))]
  return {
    summary: `${speakers.length ? `${speakers.slice(0, 5).join(', ')} met. ` : ''}${decisions.length} decision${decisions.length === 1 ? '' : 's'}, ${actionItems.length} action item${actionItems.length === 1 ? '' : 's'} and ${assumptions.length} assumption${assumptions.length === 1 ? '' : 's'} were captured.`.slice(0, 800),
    decisions,
    assumptions,
    actionItems,
    openQuestions,
  }
}
