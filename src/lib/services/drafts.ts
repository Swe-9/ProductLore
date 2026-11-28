/**
 * AI drafting for the Learning Library (experiment / launch retros) and
 * Context Briefs. Drafts are always created with status 'draft' and are never
 * indexed; a human editor must review and publish them (enforced by DB
 * triggers and RLS, see 003_guards.sql).
 */
import { providerLabel } from '@/lib/ai/llm'
import { llmFor } from '@/lib/ai/policy'
import { metricRecordText } from '@/lib/ai/local'
import { briefPrompt, retroPrompt } from '@/lib/ai/prompts'
import { briefOutputSchema, retroOutputSchema } from '@/lib/ai/schemas'
import type { GenerateMeta, SourceRecord } from '@/lib/ai/types'
import { type ValidatedClaim, cleanModelText, sourceMap, validateClaims } from '@/lib/citations/validate'
import { type Queryable, many, maybeOne } from '@/lib/db'
import { env } from '@/lib/env'
import { decisionText } from './indexing'
import { effectiveConfidence } from './assumptions'
import { chunkToSource, retrieve } from './retrieval'

export interface MetricRow {
  id: string
  name: string
  unit: string
  direction: 'increase' | 'decrease'
  baseline: number | null
  predicted: number
  actual: number | null
}

export interface RetroBody {
  kind: 'retro'
  metrics: (MetricRow & { met: boolean | null; delta: number | null })[]
  outcome: ValidatedClaim[]
  whatWorked: ValidatedClaim[]
  whatDidNot: ValidatedClaim[]
  learnings: ValidatedClaim[]
  suggestions: string[]
  droppedClaims: number
}

export function metricMet(m: Pick<MetricRow, 'direction' | 'predicted' | 'actual'>): boolean | null {
  if (m.actual === null) return null
  return m.direction === 'increase' ? m.actual >= m.predicted : m.actual <= m.predicted
}

export async function draftRetro(c: Queryable, workspaceId: string, experimentId: string, createdBy: string | null): Promise<string> {
  const exp = await maybeOne<{ id: string; title: string; kind: string; hypothesis: string; notes: string; area_id: string | null; start_date: string | null; end_date: string | null }>(
    c,
    `select id, title, kind, hypothesis, notes, area_id, start_date::text, end_date::text from experiments where id = $1 and workspace_id = $2`,
    [experimentId, workspaceId],
  )
  if (!exp) throw new Error('Experiment not found')
  const metrics = await many<MetricRow>(c, `select id, name, unit, direction, baseline, predicted, actual from experiment_metrics where experiment_id = $1 order by name`, [experimentId])

  const metricRecords = metrics.map((m) => ({
    record: { id: `metric:${m.id}`, kind: 'metric' as const, title: `${exp.title} - ${m.name}`, text: metricRecordText(m), sourceType: 'metric', entityId: m.id, relevance: 1 },
    ...m,
  }))
  const records: SourceRecord[] = metricRecords.map((m) => m.record)
  if (exp.notes.trim()) {
    records.push({ id: `experiment:${exp.id}`, kind: 'experiment', title: `${exp.title} - notes`, text: exp.notes, sourceType: 'experiment', entityId: exp.id, relevance: 0.9 })
  }
  const { chunks } = await retrieve(c, workspaceId, `${exp.title}. ${exp.hypothesis}`, { limit: 8, origins: ['source'], userId: createdBy })
  records.push(...chunks.filter((ch) => ch.relevance >= 0.12).map(chunkToSource))

  const llm = await llmFor(c, workspaceId, createdBy)
  const meta: GenerateMeta = {}
  const { system, prompt } = retroPrompt(exp, records)
  const out = await llm.generate({ task: 'retro', system, prompt, schema: retroOutputSchema, input: { experiment: exp, metrics: metricRecords, sources: records }, meta })
  const map = sourceMap(records)
  const opts = { quarantineThreshold: env().QUARANTINE_RISK_THRESHOLD, minSupport: 0.2 }
  const sections = {
    outcome: validateClaims(out.outcome, map, opts),
    whatWorked: validateClaims(out.whatWorked, map, opts),
    whatDidNot: validateClaims(out.whatDidNot, map, opts),
    learnings: validateClaims(out.learnings, map, opts),
  }
  const body: RetroBody = {
    kind: 'retro',
    metrics: metrics.map((m) => ({ ...m, met: metricMet(m), delta: m.actual === null ? null : Number((m.actual - m.predicted).toFixed(4)) })),
    outcome: sections.outcome.claims,
    whatWorked: sections.whatWorked.claims,
    whatDidNot: sections.whatDidNot.claims,
    learnings: sections.learnings.claims,
    suggestions: out.suggestions.map(cleanModelText).filter(Boolean),
    droppedClaims: Object.values(sections).reduce((a, s) => a + s.report.droppedClaims.length, 0),
  }
  const hit = body.metrics.filter((m) => m.met === true).length
  const measured = body.metrics.filter((m) => m.met !== null).length
  const summary = measured === 0 ? 'No actual results recorded yet.' : `${hit} of ${measured} metrics met or beat their prediction.`
  const citations = [...new Set(Object.values(sections).flatMap((s) => s.claims.flatMap((cl) => cl.citations.map((ci) => ci.sourceId))))]

  const r = await c.query<{ id: string }>(
    `insert into learnings (workspace_id, experiment_id, area_id, title, summary, body, citations, origin, status, provider, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, 'ai', 'draft', $8, $9) returning id`,
    [workspaceId, exp.id, exp.area_id, `${exp.kind === 'launch' ? 'Launch' : 'Experiment'} retro: ${exp.title}`.slice(0, 200), summary, body, JSON.stringify(citations), meta.provider ?? providerLabel(llm), createdBy],
  )
  return r.rows[0]!.id
}

export interface BriefContent {
  kind: 'brief'
  timeline: { date: string | null; type: 'decision' | 'learning' | 'experiment'; title: string; id: string; detail: string }[]
  assumptions: { id: string; statement: string; status: string; confidence: number; effectiveConfidence: number; reviewDate: string }[]
  summary: ValidatedClaim[]
  themes: ValidatedClaim[]
  openQuestions: string[]
  stats: { decisions: number; learnings: number; experiments: number; documents: number; assumptions: number }
}

export async function draftBrief(c: Queryable, workspaceId: string, areaId: string, createdBy: string | null): Promise<string> {
  const area = await maybeOne<{ id: string; name: string; description: string }>(c, `select id, name, description from product_areas where id = $1 and workspace_id = $2`, [areaId, workspaceId])
  if (!area) throw new Error('Product area not found')
  const decisions = await many<{ id: string; title: string; context: string; options: []; choice: string; rationale: string; decided_at: string | null; owner_name: string | null; status: string }>(
    c,
    `select d.id, d.title, d.context, d.options, d.choice, d.rationale, d.decided_at::text, d.status, u.name as owner_name
     from decisions d left join users u on u.id = d.owner_id where d.workspace_id = $1 and d.area_id = $2 order by d.decided_at nulls last limit 40`,
    [workspaceId, areaId],
  )
  const learnings = await many<{ id: string; title: string; summary: string; published_at: string | null }>(
    c,
    `select id, title, summary, published_at::date::text as published_at from learnings where workspace_id = $1 and area_id = $2 and status = 'published' order by published_at limit 20`,
    [workspaceId, areaId],
  )
  const experiments = await many<{ id: string; title: string; kind: string; status: string; start_date: string | null; hypothesis: string }>(
    c,
    `select id, title, kind, status, start_date::text, hypothesis from experiments where workspace_id = $1 and area_id = $2 order by start_date nulls last limit 30`,
    [workspaceId, areaId],
  )
  const assumptions = await many<{ id: string; statement: string; status: string; confidence: number; last_validated_at: string; review_date: string }>(
    c,
    `select id, statement, status, confidence, last_validated_at::text, review_date::text from assumptions where workspace_id = $1 and area_id = $2 order by created_at limit 30`,
    [workspaceId, areaId],
  )
  const docCount = await maybeOne<{ n: number }>(c, `select count(*)::int as n from documents where workspace_id = $1 and area_id = $2`, [workspaceId, areaId])

  const records: SourceRecord[] = [
    ...decisions.map((d) => ({ id: `decision:${d.id}`, kind: 'decision' as const, title: d.title, text: decisionText(d).replace(/^Decision: /, ''), sourceType: 'decision', date: d.decided_at, entityId: d.id, relevance: 0.9 })),
    ...learnings.map((l) => ({ id: `learning:${l.id}`, kind: 'learning' as const, title: l.title, text: `${l.title}. ${l.summary}`, sourceType: 'learning', date: l.published_at, entityId: l.id, relevance: 0.85 })),
    ...assumptions.map((a) => ({ id: `assumption:${a.id}`, kind: 'assumption' as const, title: 'Assumption', text: `${a.statement} (status: ${a.status})`, sourceType: 'assumption', entityId: a.id, relevance: 0.8 })),
  ]
  const { chunks } = await retrieve(c, workspaceId, `${area.name}. ${area.description}`, { areaId, origins: ['source'], limit: 8, userId: createdBy })
  records.push(...chunks.filter((ch) => ch.relevance >= 0.1).map(chunkToSource))

  const llm = await llmFor(c, workspaceId, createdBy)
  const meta: GenerateMeta = {}
  const { system, prompt } = briefPrompt(area, records)
  const out = await llm.generate({ task: 'brief', system, prompt, schema: briefOutputSchema, input: { area, records }, meta })
  const map = sourceMap(records)
  const opts = { quarantineThreshold: env().QUARANTINE_RISK_THRESHOLD, minSupport: 0.25 }
  const now = new Date()
  const content: BriefContent = {
    kind: 'brief',
    timeline: [
      ...decisions.map((d) => ({ date: d.decided_at, type: 'decision' as const, title: d.title, id: d.id, detail: d.choice })),
      ...learnings.map((l) => ({ date: l.published_at, type: 'learning' as const, title: l.title, id: l.id, detail: l.summary })),
      ...experiments.map((e) => ({ date: e.start_date, type: 'experiment' as const, title: e.title, id: e.id, detail: `${e.kind} - ${e.status}` })),
    ].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999')),
    assumptions: assumptions.map((a) => ({
      id: a.id,
      statement: a.statement,
      status: a.status,
      confidence: a.confidence,
      effectiveConfidence: effectiveConfidence(a.confidence, a.last_validated_at, now),
      reviewDate: a.review_date,
    })),
    summary: validateClaims(out.summary, map, opts).claims,
    themes: validateClaims(out.themes, map, opts).claims,
    openQuestions: out.openQuestions.map(cleanModelText).filter(Boolean),
    stats: { decisions: decisions.length, learnings: learnings.length, experiments: experiments.length, documents: docCount?.n ?? 0, assumptions: assumptions.length },
  }
  const r = await c.query<{ id: string }>(
    `insert into briefs (workspace_id, area_id, title, content, status, provider, created_by) values ($1, $2, $3, $4, 'draft', $5, $6) returning id`,
    [workspaceId, areaId, `History of ${area.name}`, content, meta.provider ?? providerLabel(llm), createdBy],
  )
  return r.rows[0]!.id
}
