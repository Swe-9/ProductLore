/**
 * Domain commands (decisions, assumptions, evidence, experiments, review).
 * Every function takes a tenant-scoped client (withTenant) so RLS applies;
 * input is validated with zod at this boundary.
 */
import { z } from 'zod'
import { type Queryable, maybeOne, one } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { audit } from './audit'
import { ingestDocument } from './indexing'

export interface Actor {
  workspaceId: string
  userId: string
}

const uuid = z.string().uuid()
const optUuid = z.preprocess((v) => (v === '' || v === undefined ? null : v), uuid.nullable())
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
const optDate = z.preprocess((v) => (v === '' || v === undefined ? null : v), isoDate.nullable())

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export const optionSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).default(''),
  pros: z.string().trim().max(1000).default(''),
  cons: z.string().trim().max(1000).default(''),
})

export const decisionSchema = z.object({
  title: z.string().trim().min(3).max(200),
  context: z.string().trim().max(10_000).default(''),
  options: z.array(optionSchema).max(12).default([]),
  choice: z.string().trim().max(2000).default(''),
  rationale: z.string().trim().max(10_000).default(''),
  ownerId: optUuid.default(null),
  decidedAt: optDate.default(null),
  areaId: optUuid.default(null),
  status: z.enum(['proposed', 'decided', 'superseded', 'revisit']).default('decided'),
  assumptionIds: z.array(uuid).max(50).default([]),
})
export type DecisionInput = z.input<typeof decisionSchema>

export async function saveDecision(c: Queryable, actor: Actor, raw: DecisionInput, id?: string): Promise<string> {
  const d = decisionSchema.parse(raw)
  let decisionId: string
  if (id) {
    const r = await c.query(
      `update decisions set title=$2, context=$3, options=$4, choice=$5, rationale=$6, owner_id=$7, decided_at=$8, area_id=$9, status=$10, updated_at=now()
       where id=$1 returning id`,
      [id, d.title, d.context, JSON.stringify(d.options), d.choice, d.rationale, d.ownerId, d.decidedAt, d.areaId, d.status],
    )
    if (!r.rowCount) throw new NotFoundError('Decision not found')
    decisionId = id
    await c.query(`delete from decision_assumptions where decision_id = $1`, [id])
  } else {
    const r = await one<{ id: string }>(
      c,
      `insert into decisions (workspace_id, title, context, options, choice, rationale, owner_id, decided_at, area_id, status, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [actor.workspaceId, d.title, d.context, JSON.stringify(d.options), d.choice, d.rationale, d.ownerId, d.decidedAt, d.areaId, d.status, actor.userId],
    )
    decisionId = r.id
  }
  for (const aId of new Set(d.assumptionIds)) {
    await c.query(`insert into decision_assumptions (workspace_id, decision_id, assumption_id) values ($1, $2, $3) on conflict do nothing`, [actor.workspaceId, decisionId, aId])
  }
  await enqueue(c, actor.workspaceId, 'decision.index', { decisionId }, { dedupeKey: `decision:${decisionId}`, priority: 40 })
  await audit(c, { ...actorOf(actor), action: id ? 'decision.updated' : 'decision.created', entity: 'decision', entityId: decisionId })
  return decisionId
}

export async function deleteDecision(c: Queryable, actor: Actor, id: string) {
  const r = await c.query(`delete from decisions where id = $1`, [uuid.parse(id)])
  if (!r.rowCount) throw new NotFoundError('Decision not found')
  await audit(c, { ...actorOf(actor), action: 'decision.deleted', entity: 'decision', entityId: id })
}

// ---------------------------------------------------------------------------
// Assumptions
// ---------------------------------------------------------------------------

export const assumptionSchema = z.object({
  statement: z.string().trim().min(5).max(500),
  ownerId: optUuid.default(null),
  confidence: z.coerce.number().min(0).max(1),
  reviewDate: isoDate,
  invalidationSignals: z.array(z.string().trim().min(3).max(300)).max(20).default([]),
  areaId: optUuid.default(null),
  status: z.enum(['active', 'at_risk', 'validated', 'invalidated']).default('active'),
})
export type AssumptionInput = z.input<typeof assumptionSchema>

export async function saveAssumption(c: Queryable, actor: Actor, raw: AssumptionInput, id?: string): Promise<string> {
  const a = assumptionSchema.parse(raw)
  let assumptionId: string
  if (id) {
    const r = await c.query(
      `update assumptions set statement=$2, owner_id=$3, confidence=$4, review_date=$5, invalidation_signals=$6, area_id=$7, status=$8, updated_at=now()
       where id=$1 returning id`,
      [id, a.statement, a.ownerId, a.confidence, a.reviewDate, a.invalidationSignals, a.areaId, a.status],
    )
    if (!r.rowCount) throw new NotFoundError('Assumption not found')
    assumptionId = id
  } else {
    const r = await one<{ id: string }>(
      c,
      `insert into assumptions (workspace_id, statement, owner_id, confidence, review_date, invalidation_signals, area_id, status, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [actor.workspaceId, a.statement, a.ownerId, a.confidence, a.reviewDate, a.invalidationSignals, a.areaId, a.status, actor.userId],
    )
    assumptionId = r.id
  }
  // Check the (new or edited) assumption against all existing evidence.
  await enqueue(c, actor.workspaceId, 'assumptions.watch', { assumptionId }, { dedupeKey: `watch:${assumptionId}`, priority: 60 })
  await audit(c, { ...actorOf(actor), action: id ? 'assumption.updated' : 'assumption.created', entity: 'assumption', entityId: assumptionId })
  return assumptionId
}

/** Owner re-validates: resets decay clock, optionally sets new confidence/review date. */
export async function revalidateAssumption(c: Queryable, actor: Actor, id: string, raw: { confidence: number; reviewDate: string; note?: string }) {
  const v = z.object({ confidence: z.coerce.number().min(0).max(1), reviewDate: isoDate, note: z.string().max(1000).optional() }).parse(raw)
  const r = await c.query(
    `update assumptions set confidence=$2, review_date=$3, last_validated_at=now(), status='active', updated_at=now() where id=$1`,
    [uuid.parse(id), v.confidence, v.reviewDate],
  )
  if (!r.rowCount) throw new NotFoundError('Assumption not found')
  await c.query(
    `update assumption_flags set status='dismissed', resolved_by=$2, resolved_at=now(), resolution_note=coalesce($3, 'Revalidated by owner')
     where assumption_id=$1 and status='open' and kind <> 'contradiction'`,
    [id, actor.userId, v.note ?? null],
  )
  await audit(c, { ...actorOf(actor), action: 'assumption.revalidated', entity: 'assumption', entityId: id, data: v })
}

export async function resolveFlag(c: Queryable, actor: Actor, flagId: string, resolution: 'confirmed' | 'dismissed', note?: string) {
  const res = z.enum(['confirmed', 'dismissed']).parse(resolution)
  const flag = await maybeOne<{ assumption_id: string; kind: string; document_id: string | null; quote: string | null }>(
    c,
    `update assumption_flags set status=$2, resolved_by=$3, resolved_at=now(), resolution_note=$4 where id=$1 and status='open'
     returning assumption_id, kind, document_id, quote`,
    [uuid.parse(flagId), res, actor.userId, note?.slice(0, 1000) ?? null],
  )
  if (!flag) throw new NotFoundError('Open flag not found')
  if (res === 'confirmed' && flag.kind === 'contradiction') {
    await c.query(`update assumptions set status='invalidated', updated_at=now() where id=$1`, [flag.assumption_id])
    if (flag.document_id) {
      await c.query(
        `insert into evidence_links (workspace_id, assumption_id, document_id, note, stance, created_by) values ($1,$2,$3,$4,'contradicts',$5)`,
        [actor.workspaceId, flag.assumption_id, flag.document_id, flag.quote ?? '', actor.userId],
      )
    }
  } else if (res === 'dismissed') {
    // Return to active if no other open contradiction remains.
    await c.query(
      `update assumptions set status='active', updated_at=now() where id=$1 and status='at_risk'
       and not exists (select 1 from assumption_flags f where f.assumption_id=$1 and f.status='open' and f.kind='contradiction')`,
      [flag.assumption_id],
    )
  }
  await audit(c, { ...actorOf(actor), action: `flag.${res}`, entity: 'assumption_flag', entityId: flagId })
}

// ---------------------------------------------------------------------------
// Evidence
// ---------------------------------------------------------------------------

export const evidenceSchema = z.object({
  target: z.enum(['decision', 'assumption']),
  targetId: uuid,
  documentId: uuid,
  note: z.string().trim().max(1000).default(''),
  stance: z.enum(['supports', 'contradicts', 'context']).default('supports'),
})

export async function linkEvidence(c: Queryable, actor: Actor, raw: z.input<typeof evidenceSchema>) {
  const e = evidenceSchema.parse(raw)
  await c.query(
    `insert into evidence_links (workspace_id, decision_id, assumption_id, document_id, note, stance, created_by) values ($1,$2,$3,$4,$5,$6,$7)`,
    [actor.workspaceId, e.target === 'decision' ? e.targetId : null, e.target === 'assumption' ? e.targetId : null, e.documentId, e.note, e.stance, actor.userId],
  )
  await audit(c, { ...actorOf(actor), action: 'evidence.linked', entity: e.target, entityId: e.targetId, data: { documentId: e.documentId } })
}

export async function unlinkEvidence(c: Queryable, actor: Actor, id: string) {
  await c.query(`delete from evidence_links where id = $1`, [uuid.parse(id)])
  await audit(c, { ...actorOf(actor), action: 'evidence.unlinked', entity: 'evidence', entityId: id })
}

// ---------------------------------------------------------------------------
// Uploads (manual ingestion: paste or upload text/markdown/CSV/JSON exports)
// ---------------------------------------------------------------------------

export const uploadSchema = z.object({
  title: z.string().trim().min(1).max(300),
  content: z.string().min(1).max(500_000),
  sourceType: z.enum(['upload', 'slack', 'gdrive', 'jira', 'linear', 'notion', 'confluence', 'meeting']).default('upload'),
  url: z.preprocess((v) => (v === '' ? null : v), z.string().url().nullable().default(null)),
  author: z.preprocess((v) => (v === '' ? null : v), z.string().max(200).nullable().default(null)),
  sourceDate: optDate.default(null),
  areaId: optUuid.default(null),
})

export async function uploadDocument(c: Queryable, actor: Actor, raw: z.input<typeof uploadSchema>) {
  const u = uploadSchema.parse(raw)
  const r = await ingestDocument(c, actor.workspaceId, {
    sourceType: u.sourceType,
    externalId: `manual:${crypto.randomUUID()}`,
    title: u.title,
    content: u.content,
    url: u.url,
    author: u.author,
    sourceCreatedAt: u.sourceDate,
    areaId: u.areaId,
    metadata: { uploadedBy: actor.userId },
  })
  await audit(c, { ...actorOf(actor), action: 'document.uploaded', entity: 'document', entityId: r.id })
  return r.id
}

// ---------------------------------------------------------------------------
// Experiments
// ---------------------------------------------------------------------------

export const metricSchema = z.object({
  name: z.string().trim().min(1).max(120),
  unit: z.string().trim().max(20).default(''),
  direction: z.enum(['increase', 'decrease']).default('increase'),
  baseline: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().finite().nullable()),
  predicted: z.coerce.number().finite(),
  actual: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().finite().nullable()),
})

export const experimentSchema = z.object({
  title: z.string().trim().min(3).max(200),
  kind: z.enum(['experiment', 'launch']).default('experiment'),
  hypothesis: z.string().trim().max(5000).default(''),
  status: z.enum(['planned', 'running', 'completed']).default('running'),
  startDate: optDate.default(null),
  endDate: optDate.default(null),
  ownerId: optUuid.default(null),
  decisionId: optUuid.default(null),
  areaId: optUuid.default(null),
  notes: z.string().trim().max(20_000).default(''),
  metrics: z.array(metricSchema).max(20).default([]),
})
export type ExperimentInput = z.input<typeof experimentSchema>

export async function saveExperiment(c: Queryable, actor: Actor, raw: ExperimentInput, id?: string): Promise<string> {
  const e = experimentSchema.parse(raw)
  let expId: string
  if (id) {
    const r = await c.query(
      `update experiments set title=$2, kind=$3, hypothesis=$4, status=$5, start_date=$6, end_date=$7, owner_id=$8, decision_id=$9, area_id=$10, notes=$11 where id=$1`,
      [id, e.title, e.kind, e.hypothesis, e.status, e.startDate, e.endDate, e.ownerId, e.decisionId, e.areaId, e.notes],
    )
    if (!r.rowCount) throw new NotFoundError('Experiment not found')
    expId = id
    await c.query(`delete from experiment_metrics where experiment_id = $1`, [id])
  } else {
    expId = (
      await one<{ id: string }>(
        c,
        `insert into experiments (workspace_id, title, kind, hypothesis, status, start_date, end_date, owner_id, decision_id, area_id, notes, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [actor.workspaceId, e.title, e.kind, e.hypothesis, e.status, e.startDate, e.endDate, e.ownerId, e.decisionId, e.areaId, e.notes, actor.userId],
      )
    ).id
  }
  for (const m of e.metrics) {
    await c.query(
      `insert into experiment_metrics (workspace_id, experiment_id, name, unit, direction, baseline, predicted, actual) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [actor.workspaceId, expId, m.name, m.unit, m.direction, m.baseline, m.predicted, m.actual],
    )
  }
  await audit(c, { ...actorOf(actor), action: id ? 'experiment.updated' : 'experiment.created', entity: 'experiment', entityId: expId })
  return expId
}

export async function requestRetroDraft(c: Queryable, actor: Actor, experimentId: string) {
  const exp = await maybeOne(c, `select 1 from experiments where id = $1`, [uuid.parse(experimentId)])
  if (!exp) throw new NotFoundError('Experiment not found')
  return enqueue(c, actor.workspaceId, 'retro.draft', { experimentId, requestedBy: actor.userId }, { dedupeKey: `retro:${experimentId}`, priority: 30 })
}

export async function requestBriefDraft(c: Queryable, actor: Actor, areaId: string) {
  const area = await maybeOne(c, `select 1 from product_areas where id = $1`, [uuid.parse(areaId)])
  if (!area) throw new NotFoundError('Product area not found')
  return enqueue(c, actor.workspaceId, 'brief.draft', { areaId, requestedBy: actor.userId }, { dedupeKey: `brief:${areaId}`, priority: 30 })
}

// ---------------------------------------------------------------------------
// Human review of AI drafts
// ---------------------------------------------------------------------------

export const learningEditSchema = z.object({
  title: z.string().trim().min(3).max(200),
  summary: z.string().trim().max(5000),
})

export async function updateLearningDraft(c: Queryable, actor: Actor, id: string, raw: z.input<typeof learningEditSchema>, body?: unknown) {
  const v = learningEditSchema.parse(raw)
  const r = await c.query(
    `update learnings set title=$2, summary=$3, body=coalesce($4, body) where id=$1 and status='draft'`,
    [uuid.parse(id), v.title, v.summary, body === undefined ? null : JSON.stringify(body)],
  )
  if (!r.rowCount) throw new NotFoundError('Draft not found (published learnings must be unpublished before editing)')
  await audit(c, { ...actorOf(actor), action: 'learning.edited', entity: 'learning', entityId: id })
}

/** Human approval. The DB trigger independently requires reviewed_by = the acting user. */
export async function reviewLearning(c: Queryable, actor: Actor, id: string, decision: 'publish' | 'reject' | 'unpublish', note?: string) {
  const d = z.enum(['publish', 'reject', 'unpublish']).parse(decision)
  const next = d === 'publish' ? 'published' : d === 'reject' ? 'rejected' : 'draft'
  const r = await c.query(
    `update learnings set status=$2::review_status, reviewed_by=$3, reviewed_at=now(), review_note=$4,
       published_at = case when $2::review_status = 'published' then now() else null end
     where id=$1 and status <> $2::review_status returning id`,
    [uuid.parse(id), next, actor.userId, note?.slice(0, 2000) ?? null],
  )
  if (!r.rowCount) throw new NotFoundError('Learning not found or already in that state')
  if (next === 'published') await enqueue(c, actor.workspaceId, 'learning.index', { learningId: id }, { dedupeKey: `learning:${id}`, priority: 40 })
  await audit(c, { ...actorOf(actor), action: `learning.${d}`, entity: 'learning', entityId: id })
}

export async function reviewBrief(c: Queryable, actor: Actor, id: string, decision: 'publish' | 'reject', note?: string) {
  const d = z.enum(['publish', 'reject']).parse(decision)
  const next = d === 'publish' ? 'published' : 'rejected'
  const r = await c.query(
    `update briefs set status=$2::review_status, reviewed_by=$3, reviewed_at=now(), review_note=$4,
       published_at = case when $2::review_status = 'published' then now() else null end
     where id=$1 and status = 'draft' returning area_id`,
    [uuid.parse(id), next, actor.userId, note?.slice(0, 2000) ?? null],
  )
  if (!r.rowCount) throw new NotFoundError('Draft brief not found')
  await audit(c, { ...actorOf(actor), action: `brief.${d}`, entity: 'brief', entityId: id })
}

// ---------------------------------------------------------------------------

export const areaSchema = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000).default('') })

export async function createArea(c: Queryable, actor: Actor, raw: z.input<typeof areaSchema>) {
  const a = areaSchema.parse(raw)
  const base = a.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'area'
  const taken = await maybeOne(c, `select 1 from product_areas where slug = $1`, [base])
  const slug = taken ? `${base}-${Math.random().toString(36).slice(2, 6)}` : base
  const r = await one<{ id: string }>(c, `insert into product_areas (workspace_id, name, slug, description) values ($1,$2,$3,$4) returning id`, [actor.workspaceId, a.name, slug, a.description])
  await audit(c, { ...actorOf(actor), action: 'area.created', entity: 'product_area', entityId: r.id })
  return r.id
}

export class NotFoundError extends Error {}

function actorOf(a: Actor) {
  return { workspaceId: a.workspaceId, actorId: a.userId }
}
