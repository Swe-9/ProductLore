/**
 * Assumption decay + watcher.
 *
 *  - Confidence decays exponentially from the last time an assumption was
 *    validated (half-life configurable per workspace, default 90 days).
 *  - The watcher (scheduled + triggered after every ingestion) compares
 *    newly-indexed source chunks against active assumptions. Each candidate
 *    contradiction must quote its source verbatim (same validator as Q&A).
 *  - Overdue reviews and decayed confidence raise flags too.
 *  - Flags notify the assumption owner in-app and via optional webhook.
 */
import { llmFor } from '@/lib/ai/policy'
import { contradictionPrompt } from '@/lib/ai/prompts'
import { contradictionOutputSchema } from '@/lib/ai/schemas'
import type { SourceRecord } from '@/lib/ai/types'
import { sourceMap, validateCitation } from '@/lib/citations/validate'
import { type Queryable, many, maybeOne } from '@/lib/db'
import { env } from '@/lib/env'
import { truncate } from '@/lib/text/tokens'
import { audit } from './audit'
import { chunkToSource, retrieve } from './retrieval'

export const DEFAULT_HALF_LIFE_DAYS = 90
export const DECAY_FLAG_THRESHOLD = 0.4
export const CONTRADICTION_MIN_CONFIDENCE = 0.5

export function effectiveConfidence(confidence: number, lastValidatedAt: Date | string, now: Date = new Date(), halfLifeDays = DEFAULT_HALF_LIFE_DAYS): number {
  const days = Math.max(0, (now.getTime() - new Date(lastValidatedAt).getTime()) / 86_400_000)
  return Number((confidence * 0.5 ** (days / halfLifeDays)).toFixed(3))
}

export function daysUntil(date: string, now: Date = new Date()): number {
  const d = new Date(`${date}T00:00:00Z`).getTime()
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.round((d - today) / 86_400_000)
}

interface AssumptionRow {
  id: string
  statement: string
  invalidation_signals: string[]
  owner_id: string | null
  confidence: number
  review_date: string
  last_validated_at: string
  status: string
}

export interface WatchResult {
  assumptionsChecked: number
  chunksConsidered: number
  flagsCreated: number
  notified: number
}

async function notify(c: Queryable, workspaceId: string, userId: string | null, n: { kind: string; title: string; body: string; link: string }) {
  if (!userId) return false
  await c.query(`insert into notifications (workspace_id, user_id, kind, title, body, link) values ($1, $2, $3, $4, $5, $6)`, [workspaceId, userId, n.kind, n.title, n.body, n.link])
  const hook = env().NOTIFY_WEBHOOK_URL
  if (hook) {
    // Best-effort outbound notification (e.g. Slack incoming webhook). Never include source text.
    fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `[Productlore] ${n.title}` }) }).catch(() => undefined)
  }
  return true
}

async function raiseFlag(
  c: Queryable,
  workspaceId: string,
  a: AssumptionRow,
  f: { kind: 'contradiction' | 'review_overdue' | 'confidence_decayed'; dedupeKey: string; documentId?: string | null; chunkId?: string | null; quote?: string | null; explanation: string; confidence?: number | null },
): Promise<boolean> {
  const r = await c.query(
    `insert into assumption_flags (workspace_id, assumption_id, kind, dedupe_key, document_id, chunk_id, quote, explanation, confidence)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (assumption_id, kind, dedupe_key) do nothing returning id`,
    [workspaceId, a.id, f.kind, f.dedupeKey, f.documentId ?? null, f.chunkId ?? null, f.quote ?? null, f.explanation, f.confidence ?? null],
  )
  if (!r.rowCount) return false
  if (f.kind === 'contradiction' && a.status === 'active') {
    await c.query(`update assumptions set status = 'at_risk', updated_at = now() where id = $1`, [a.id])
    a.status = 'at_risk'
  }
  const titles = {
    contradiction: 'New evidence may contradict an assumption',
    review_overdue: 'Assumption review is overdue',
    confidence_decayed: 'Assumption confidence has decayed',
  }
  await notify(c, workspaceId, a.owner_id, { kind: `assumption.${f.kind}`, title: titles[f.kind], body: truncate(a.statement, 200), link: `/assumptions/${a.id}` })
  return true
}

export async function runAssumptionWatch(c: Queryable, workspaceId: string, opts: { fullScan?: boolean; assumptionId?: string; now?: Date } = {}): Promise<WatchResult> {
  const now = opts.now ?? new Date()
  const settings = await maybeOne<{ settings: { assumptionHalfLifeDays?: number } }>(c, `select settings from workspaces where id = $1`, [workspaceId])
  const halfLife = settings?.settings?.assumptionHalfLifeDays ?? DEFAULT_HALF_LIFE_DAYS
  const state = await maybeOne<{ last_chunk_at: string | null }>(c, `select last_chunk_at::text from watch_state where workspace_id = $1`, [workspaceId])
  const since = opts.fullScan || opts.assumptionId ? null : (state?.last_chunk_at ?? null)
  const assumptions = await many<AssumptionRow>(
    c,
    `select id, statement, invalidation_signals, owner_id, confidence, review_date::text, last_validated_at::text, status
     from assumptions where workspace_id = $1 and status in ('active', 'at_risk') and ($2::uuid is null or id = $2)`,
    [workspaceId, opts.assumptionId ?? null],
  )
  const result: WatchResult = { assumptionsChecked: assumptions.length, chunksConsidered: 0, flagsCreated: 0, notified: 0 }
  const maxChunk = await maybeOne<{ max: string | null }>(c, `select max(created_at)::text as max from chunks where workspace_id = $1 and origin = 'source'`, [workspaceId])

  // --- 1. contradiction detection against new evidence -----------------------
  const pairs = new Map<string, SourceRecord>()
  const perAssumption = new Map<string, Set<string>>()
  for (const a of assumptions) {
    const query = [a.statement, ...a.invalidation_signals].join('. ')
    const { chunks } = await retrieve(c, workspaceId, query, { origins: ['source'], since, limit: 6 })
    const ids = new Set<string>()
    for (const ch of chunks.filter((x) => x.relevance >= 0.1)) {
      pairs.set(ch.chunkId, chunkToSource(ch))
      ids.add(ch.chunkId)
    }
    perAssumption.set(a.id, ids)
  }
  result.chunksConsidered = pairs.size
  if (pairs.size > 0) {
    const sources = [...pairs.values()]
    const input = {
      assumptions: assumptions.filter((a) => (perAssumption.get(a.id)?.size ?? 0) > 0).map((a) => ({ id: a.id, statement: a.statement, signals: a.invalidation_signals })),
      sources,
    }
    const { system, prompt } = contradictionPrompt(input.assumptions, sources)
    const out = await (await llmFor(c, workspaceId)).generate({ task: 'contradiction', system, prompt, schema: contradictionOutputSchema, input })
    const byId = new Map(assumptions.map((a) => [a.id, a]))
    const map = sourceMap(sources)
    for (const v of out.verdicts) {
      if (v.relation !== 'contradicts' || v.confidence < CONTRADICTION_MIN_CONFIDENCE) continue
      const a = byId.get(v.assumptionId)
      // Only pairs we actually retrieved for this assumption, with a verbatim quote.
      if (!a || !perAssumption.get(a.id)?.has(v.sourceId)) continue
      const check = validateCitation(v.sourceId, v.quote, map, { quarantineThreshold: env().QUARANTINE_RISK_THRESHOLD })
      if (!check.ok) continue
      const src = map.get(v.sourceId)!
      const created = await raiseFlag(c, workspaceId, a, {
        kind: 'contradiction',
        dedupeKey: src.documentId ?? v.sourceId,
        documentId: src.documentId,
        chunkId: v.sourceId,
        quote: check.citation.quote,
        explanation: truncate(v.explanation, 600),
        confidence: v.confidence,
      })
      if (created) {
        result.flagsCreated++
        if (a.owner_id) result.notified++
      }
    }
  }

  // --- 2. overdue reviews & decayed confidence ---------------------------------
  for (const a of assumptions) {
    if (daysUntil(a.review_date, now) < 0) {
      if (await raiseFlag(c, workspaceId, a, { kind: 'review_overdue', dedupeKey: a.review_date, explanation: `Review was due on ${a.review_date}.` })) {
        result.flagsCreated++
        if (a.owner_id) result.notified++
      }
    }
    const eff = effectiveConfidence(a.confidence, a.last_validated_at, now, halfLife)
    if (a.confidence >= DECAY_FLAG_THRESHOLD && eff < DECAY_FLAG_THRESHOLD) {
      const created = await raiseFlag(c, workspaceId, a, {
        kind: 'confidence_decayed',
        dedupeKey: a.last_validated_at.slice(0, 10),
        explanation: `Confidence decayed from ${a.confidence.toFixed(2)} to ${eff.toFixed(2)} since last validation (${halfLife}-day half-life).`,
        confidence: eff,
      })
      if (created) {
        result.flagsCreated++
        if (a.owner_id) result.notified++
      }
    }
  }

  await c.query(
    `insert into watch_state (workspace_id, last_chunk_at, last_run_at) values ($1, $2, now())
     on conflict (workspace_id) do update set last_chunk_at = greatest(watch_state.last_chunk_at, excluded.last_chunk_at), last_run_at = now()`,
    [workspaceId, maxChunk?.max ?? null],
  )
  if (result.flagsCreated > 0) {
    await audit(c, { workspaceId, actorId: null, action: 'assumptions.watch', entity: 'assumption_flags', data: { ...result } })
  }
  return result
}
