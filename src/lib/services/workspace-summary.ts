/**
 * AI "state of the project" brief shown at the top of the dashboard.
 *
 * Built only from the same records the dashboard shows (recent decisions,
 * live assumptions, experiments, review queue). The model's highlights must
 * reference one of those records by id; anything else is dropped. The result
 * is cached in workspaces.settings and regenerated only when the underlying
 * data changes (fingerprint) or a member clicks Refresh.
 */
import { createHash } from 'node:crypto'
import { providerLabel } from '@/lib/ai/llm'
import { llmFor } from '@/lib/ai/policy'
import { workspaceSummaryPrompt } from '@/lib/ai/prompts'
import { type WorkspaceSummary, workspaceSummarySchema } from '@/lib/ai/schemas'
import type { GenerateMeta, SourceRecord } from '@/lib/ai/types'
import { type Queryable, many, maybeOne } from '@/lib/db'
import { cleanModelText } from '@/lib/citations/validate'

export interface StoredSummary extends WorkspaceSummary {
  fingerprint: string
  provider: string
  generatedAt: string
  /** id -> link, for highlights that reference a record. */
  links: Record<string, string>
}

interface Stats {
  decisions: number
  assumptions: number
  atRisk: number
  invalidated: number
  running: number
  planned: number
  completed: number
  drafts: number
  sources: number
}

async function collect(c: Queryable, workspaceId: string) {
  const ws = (await maybeOne<{ name: string; product: string | null; summary: StoredSummary | null }>(
    c,
    `select w.name, w.settings->>'product' as product, s.content as summary
     from workspaces w left join workspace_summaries s on s.workspace_id = w.id where w.id = $1`,
    [workspaceId],
  ))!
  const stats = (await maybeOne<Stats>(
    c,
    `select (select count(*)::int from decisions) as decisions,
            (select count(*)::int from assumptions where status in ('active','at_risk')) as assumptions,
            (select count(*)::int from assumptions where status = 'at_risk') as "atRisk",
            (select count(*)::int from assumptions where status = 'invalidated') as invalidated,
            (select count(*)::int from experiments where status = 'running') as running,
            (select count(*)::int from experiments where status = 'planned') as planned,
            (select count(*)::int from experiments where status = 'completed') as completed,
            (select count(*)::int from learnings where status = 'draft') + (select count(*)::int from briefs where status = 'draft') as drafts,
            (select count(*)::int from documents) as sources`,
  ))!
  const decisions = await many<{ id: string; title: string; choice: string; status: string; decided_at: string | null }>(
    c,
    `select id, title, choice, status, decided_at::text from decisions order by decided_at desc nulls last limit 6`,
  )
  const assumptions = await many<{ id: string; statement: string; status: string }>(
    c,
    `select id, statement, status from assumptions where status in ('at_risk', 'invalidated', 'active') order by (status = 'at_risk') desc, (status = 'invalidated') desc, updated_at desc limit 5`,
  )
  const experiments = await many<{ id: string; title: string; status: string; met: number; measured: number }>(
    c,
    `select e.id, e.title, e.status,
            (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null
               and ((m.direction = 'increase' and m.actual >= m.predicted) or (m.direction = 'decrease' and m.actual <= m.predicted))) as met,
            (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null) as measured
     from experiments e order by (e.status = 'running') desc, e.start_date desc nulls last limit 5`,
  )
  const records: SourceRecord[] = [
    ...decisions.map((d) => ({ id: `d:${d.id}`, kind: 'decision' as const, title: d.title, date: d.decided_at, text: `Decision (${d.status}, ${d.decided_at ?? 'undated'}): ${d.title}. Choice: ${d.choice}` })),
    ...assumptions.map((a) => ({ id: `a:${a.id}`, kind: 'assumption' as const, title: a.statement, text: `Assumption (status ${a.status}): ${a.statement}` })),
    ...experiments.map((e) => ({ id: `e:${e.id}`, kind: 'experiment' as const, title: e.title, text: `Experiment (status ${e.status}): ${e.title}. ${e.measured ? `${e.met} of ${e.measured} metrics met their prediction.` : 'No results yet.'}` })),
  ]
  const links: Record<string, string> = {}
  for (const r of records) {
    const [k, id] = r.id.split(':')
    links[r.id] = k === 'd' ? `/decisions/${id}` : k === 'a' ? `/assumptions/${id}` : `/experiments/${id}`
  }
  const fingerprint = createHash('sha256').update(JSON.stringify({ stats, records: records.map((r) => r.text) })).digest('hex').slice(0, 16)
  return { ws, stats, records, links, fingerprint }
}

/** Cached summary if still current, else null (no model call). */
export async function getWorkspaceSummary(c: Queryable, workspaceId: string): Promise<{ summary: StoredSummary | null; stale: boolean; empty: boolean }> {
  const { ws, stats, fingerprint } = await collect(c, workspaceId)
  const empty = stats.decisions + stats.sources + stats.assumptions === 0
  return { summary: ws.summary, stale: !ws.summary || ws.summary.fingerprint !== fingerprint, empty }
}

/** Generates and stores a fresh summary (one model call; offline fallback on any failure). */
export async function generateWorkspaceSummary(c: Queryable, workspaceId: string): Promise<StoredSummary> {
  const { ws, stats, records, links, fingerprint } = await collect(c, workspaceId)
  const llm = await llmFor(c, workspaceId)
  const meta: GenerateMeta = {}
  const { system, prompt } = workspaceSummaryPrompt({ name: ws.name, product: ws.product ?? '' }, records)
  const out = await llm.generate({ task: 'workspace_summary', system, prompt, schema: workspaceSummarySchema, input: { workspace: { name: ws.name }, stats, records }, meta, temperature: 0.2, maxTokens: 700 })
  const known = new Set(records.map((r) => r.id))
  const stored: StoredSummary = {
    headline: cleanModelText(out.headline).slice(0, 160) || ws.name,
    summary: cleanModelText(out.summary).slice(0, 700),
    // Highlights must point at a record we actually showed the model.
    highlights: out.highlights.filter((h) => known.has(h.sourceId)).map((h) => ({ ...h, text: cleanModelText(h.text).slice(0, 220) })),
    fingerprint,
    provider: meta.provider ?? providerLabel(llm),
    generatedAt: new Date().toISOString(),
    links,
  }
  await c.query(
    `insert into workspace_summaries (workspace_id, content, fingerprint, generated_at) values ($1, $2, $3, now())
     on conflict (workspace_id) do update set content = excluded.content, fingerprint = excluded.fingerprint, generated_at = now()`,
    [workspaceId, JSON.stringify(stored), fingerprint],
  )
  return stored
}
