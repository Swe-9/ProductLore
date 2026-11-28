/**
 * Demo / sample "project packs" and a generic loader that writes them through
 * the normal RLS-scoped service layer.
 *
 *  - The CLI seed loads each pack into its own demo workspace and runs jobs
 *    inline (deterministic, includes one human approval for the demo).
 *  - New users can load a pack into their own workspace from the onboarding
 *    checklist as *sample data* (flagged on its product areas, removable).
 *    In that mode, jobs are left to the worker and nothing is auto-approved.
 */
import type pg from 'pg'
import { many } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { audit } from '@/lib/services/audit'
import { ingestDocument } from '@/lib/services/indexing'
import { linkEvidence, saveAssumption, saveDecision, saveExperiment } from '@/lib/services/records'
import { agentAreas, agentAssumptions, agentDecisions, agentDocs, agentExperiments } from './agent-data'
import { billingAreas, billingAssumptions, billingDecisions, billingDocs, billingExperiments } from './billing-data'
import { pmAreas, pmAssumptions, pmDecisions, pmDocs, pmExperiments } from './pm-data'
import { type DemoAssumption, type DemoDecision, type DemoDoc, type DemoExperiment, demoAreas, demoAssumptions, demoDecisions, demoDocs, demoExperiments } from './demo-data'

export interface Pack {
  key: 'saas' | 'ai-agent' | 'pm-saas' | 'billing'
  name: string
  tagline: string
  areas: { key: string; name: string; description: string }[]
  docs: DemoDoc[]
  assumptions: DemoAssumption[]
  decisions: DemoDecision[]
  experiments: DemoExperiment[]
  /** Experiments whose retro gets drafted after loading. */
  retros: string[]
  /** Areas whose context brief gets drafted after loading. */
  briefs: string[]
}

export const PACKS: Record<Pack['key'], Pack> = {
  'ai-agent': {
    key: 'ai-agent',
    name: 'Building an AI agent',
    tagline: 'An AI support agent from PRD to pilot: RAG vs fine-tuning, model choice, evals, prompt-injection red-team, rollout and cost.',
    areas: agentAreas,
    docs: agentDocs,
    assumptions: agentAssumptions,
    decisions: agentDecisions,
    experiments: agentExperiments,
    retros: ['prompt-v2', 'pilot'],
    briefs: ['architecture'],
  },
  saas: {
    key: 'saas',
    name: 'SaaS product',
    tagline: 'A B2B analytics SaaS: usage-based pricing, onboarding checklist, mobile and enterprise readiness.',
    areas: demoAreas,
    docs: demoDocs,
    assumptions: demoAssumptions,
    decisions: demoDecisions,
    experiments: demoExperiments,
    retros: ['checklist-exp', 'usage-launch'],
    briefs: ['onboarding', 'pricing'],
  },
  'pm-saas': {
    key: 'pm-saas',
    name: 'Project management SaaS',
    tagline: 'A team-collaboration SaaS: trial length, work-email signup, real-time co-editing, calendar sync and search performance.',
    areas: pmAreas,
    docs: pmDocs,
    assumptions: pmAssumptions,
    decisions: pmDecisions,
    experiments: pmExperiments,
    retros: ['trial-exp', 'coedit-launch'],
    briefs: ['collab', 'trials'],
  },
  billing: {
    key: 'billing',
    name: 'Payments & billing SaaS',
    tagline: 'A subscription billing platform: wallet checkout, smart payment retries, sales tax, EU invoices and daily payouts.',
    areas: billingAreas,
    docs: billingDocs,
    assumptions: billingAssumptions,
    decisions: billingDecisions,
    experiments: billingExperiments,
    retros: ['wallet-exp', 'payouts-launch'],
    briefs: ['dunning', 'checkout'],
  },
}

export interface LoadedPack {
  areas: Record<string, string>
  docs: Record<string, string>
  assumptions: Record<string, string>
  decisions: Record<string, string>
  experiments: Record<string, string>
}

const isoDaysFromNow = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)

/**
 * Writes a pack into a workspace inside one tenant transaction.
 * `people` maps pack person keys to user ids (unknown keys -> fallbackOwner).
 * `includeLate=false` defers "late" evidence so callers can ingest it later.
 */
export async function writePack(
  c: pg.PoolClient,
  actor: { workspaceId: string; userId: string },
  pack: Pack,
  opts: { people?: Record<string, string>; sample?: boolean; includeLate?: boolean },
): Promise<LoadedPack> {
  const person = (k: string) => opts.people?.[k] ?? actor.userId
  const out: LoadedPack = { areas: {}, docs: {}, assumptions: {}, decisions: {}, experiments: {} }
  const existing = new Set((await many<{ slug: string }>(c, `select slug from product_areas`)).map((r) => r.slug))
  for (const a of pack.areas) {
    let slug = a.key
    for (let i = 2; existing.has(slug); i++) slug = `${a.key}-${i}`
    existing.add(slug)
    const r = await c.query<{ id: string }>(
      `insert into product_areas (workspace_id, name, slug, description, is_sample) values ($1, $2, $3, $4, $5) returning id`,
      [actor.workspaceId, opts.sample ? `${a.name} (sample)` : a.name, slug, a.description, Boolean(opts.sample)],
    )
    out.areas[a.key] = r.rows[0]!.id
  }
  const prefix = opts.sample ? `sample:${pack.key}` : `demo:${pack.key}`
  for (const d of pack.docs.filter((x) => opts.includeLate !== false || !x.late)) {
    out.docs[d.key] = (await ingestPackDoc(c, actor.workspaceId, prefix, d, out.areas)).id
  }
  for (const a of pack.assumptions) {
    out.assumptions[a.key] = await saveAssumption(c, actor, {
      statement: a.statement,
      ownerId: person(a.owner),
      confidence: a.confidence,
      reviewDate: isoDaysFromNow(a.reviewInDays),
      invalidationSignals: a.signals,
      areaId: out.areas[a.area],
      status: a.status ?? 'active',
    })
    await c.query(`update assumptions set last_validated_at = now() - make_interval(days => $2) where id = $1`, [out.assumptions[a.key], a.validatedDaysAgo])
  }
  for (const d of pack.decisions) {
    out.decisions[d.key] = await saveDecision(c, actor, {
      title: d.title,
      context: d.context,
      options: d.options,
      choice: d.choice,
      rationale: d.rationale,
      ownerId: person(d.owner),
      decidedAt: d.date,
      areaId: out.areas[d.area],
      status: d.status ?? 'decided',
      assumptionIds: d.assumptions.map((k) => out.assumptions[k]!).filter(Boolean),
    })
    for (const e of d.evidence) {
      const documentId = out.docs[e.doc]
      if (documentId) await linkEvidence(c, actor, { target: 'decision', targetId: out.decisions[d.key]!, documentId, stance: e.stance, note: e.note })
    }
  }
  for (const e of pack.experiments) {
    out.experiments[e.key] = await saveExperiment(c, actor, {
      title: e.title,
      kind: e.kind,
      hypothesis: e.hypothesis,
      status: e.status,
      startDate: e.startDate,
      endDate: e.endDate,
      ownerId: person(e.owner),
      decisionId: out.decisions[e.decision],
      areaId: out.areas[e.area],
      notes: e.notes,
      metrics: e.metrics,
    })
  }
  return out
}

export function ingestPackDoc(c: pg.PoolClient, workspaceId: string, prefix: string, d: DemoDoc, areas: Record<string, string>) {
  return ingestDocument(c, workspaceId, {
    sourceType: d.sourceType,
    externalId: `${prefix}:${d.key}`,
    title: d.title,
    content: d.content,
    url: d.url,
    author: d.author,
    sourceCreatedAt: d.date,
    areaId: areas[d.area],
  })
}

/**
 * Onboarding: load a pack into the current workspace as removable sample data.
 * Retro and brief drafts are queued after indexing; nothing is auto-approved.
 */
export async function loadSamplePack(c: pg.PoolClient, actor: { workspaceId: string; userId: string }, key: Pack['key']) {
  const pack = PACKS[key]
  const already = await many(c, `select 1 from product_areas where is_sample and name like $1`, [`${pack.areas[0]!.name}%`])
  if (already.length) throw new SampleError(`The "${pack.name}" sample project is already loaded.`)
  const loaded = await writePack(c, actor, pack, { sample: true, includeLate: true })
  for (const k of pack.retros) {
    if (loaded.experiments[k]) await enqueue(c, actor.workspaceId, 'retro.draft', { experimentId: loaded.experiments[k], requestedBy: actor.userId }, { priority: 150, runAt: new Date(Date.now() + 10_000) })
  }
  for (const k of pack.briefs) {
    if (loaded.areas[k]) await enqueue(c, actor.workspaceId, 'brief.draft', { areaId: loaded.areas[k], requestedBy: actor.userId }, { priority: 160, runAt: new Date(Date.now() + 15_000) })
  }
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'sample.loaded', entity: 'workspace', entityId: actor.workspaceId, data: { pack: key } })
  return loaded
}

/** Removes every sample product area and everything filed under it. */
export async function removeSampleData(c: pg.PoolClient, actor: { workspaceId: string; userId: string }) {
  const areas = (await many<{ id: string }>(c, `select id from product_areas where is_sample`)).map((a) => a.id)
  if (areas.length === 0) return 0
  for (const t of ['learnings', 'experiments', 'decisions', 'assumptions', 'documents']) {
    await c.query(`delete from ${t} where area_id = any($1)`, [areas])
  }
  await c.query(`delete from product_areas where id = any($1)`, [areas])
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'sample.removed', entity: 'workspace', entityId: actor.workspaceId })
  return areas.length
}

export class SampleError extends Error {}
