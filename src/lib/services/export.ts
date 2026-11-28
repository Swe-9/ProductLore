/**
 * Exports. Everything runs inside the caller's RLS-scoped transaction, so an
 * export can only ever contain what that member can already see.
 *
 *   csv      one table (decisions, assumptions, experiments, tasks, sources)
 *   md       a decision, or the whole decision log, as Markdown
 *   json     full workspace backup (records, not secrets)
 *   html     print-ready page ("Save as PDF" in the browser)
 */
import { type Queryable, many, maybeOne } from '@/lib/db'

export type ExportTable = 'decisions' | 'assumptions' | 'experiments' | 'tasks' | 'sources'

const QUERIES: Record<ExportTable, string> = {
  decisions: `select d.title, d.status, d.decided_at::text as decided_on, u.name as owner, a.name as area, d.context, d.choice, d.rationale,
                (select string_agg(s.statement, ' | ') from decision_assumptions da join assumptions s on s.id = da.assumption_id where da.decision_id = d.id) as assumptions,
                d.created_at::text as created_at
              from decisions d left join users u on u.id = d.owner_id left join product_areas a on a.id = d.area_id order by d.decided_at desc nulls last`,
  assumptions: `select s.statement, s.status, s.confidence, s.review_date::text as review_date, s.last_validated_at::text as last_validated, u.name as owner, a.name as area,
                  array_to_string(s.invalidation_signals, ' | ') as invalidation_signals,
                  (select count(*) from assumption_flags f where f.assumption_id = s.id and f.status = 'open')::int as open_flags
                from assumptions s left join users u on u.id = s.owner_id left join product_areas a on a.id = s.area_id order by s.status, s.review_date`,
  experiments: `select e.title, e.kind, e.status, e.start_date::text as start_date, e.end_date::text as end_date, u.name as owner, a.name as area, e.hypothesis,
                  (select string_agg(m.name || ': predicted ' || m.predicted || coalesce(', actual ' || m.actual, ''), ' | ') from experiment_metrics m where m.experiment_id = e.id) as metrics
                from experiments e left join users u on u.id = e.owner_id left join product_areas a on a.id = e.area_id order by e.start_date nulls last`,
  tasks: `select t.key, t.title, t.status, t.priority, u.name as assignee, t.due_date::text as due_date, t.estimate, a.name as area, d.title as decision,
            array_to_string(t.labels, ', ') as labels, t.created_at::text as created_at, t.completed_at::text as completed_at
          from tasks t left join users u on u.id = t.assignee_id left join product_areas a on a.id = t.area_id left join decisions d on d.id = t.decision_id order by t.key`,
  sources: `select d.title, d.source_type::text as type, d.author, d.source_created_at::text as date, d.url, a.name as area, d.status,
              case when d.risk_score >= 0.7 then 'quarantined' else 'clean' end as safety
            from documents d left join product_areas a on a.id = d.area_id order by d.source_created_at desc nulls last`,
}

/** RFC 4180 CSV, with formula-injection protection for spreadsheet apps. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0]!)
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')
}

export async function exportTable(c: Queryable, table: ExportTable) {
  return many<Record<string, unknown>>(c, QUERIES[table])
}

export async function decisionMarkdown(c: Queryable, id: string | null): Promise<{ title: string; md: string } | null> {
  const rows = await many<{ id: string; title: string; status: string; decided_at: string | null; owner: string | null; area: string | null; context: string; options: { title: string; description?: string; pros?: string; cons?: string }[]; choice: string; rationale: string }>(
    c,
    `select d.id, d.title, d.status, d.decided_at::text, u.name as owner, a.name as area, d.context, d.options, d.choice, d.rationale
     from decisions d left join users u on u.id = d.owner_id left join product_areas a on a.id = d.area_id
     where ($1::uuid is null or d.id = $1) order by d.decided_at desc nulls last`,
    [id],
  )
  if (!rows.length) return null
  const ws = await maybeOne<{ name: string }>(c, `select name from workspaces where id = nullif(current_setting('app.workspace_id', true), '')::uuid`)
  const out: string[] = id ? [] : [`# Decision log: ${ws?.name ?? ''}`, '', `Exported ${new Date().toISOString().slice(0, 10)} from Productlore.`, '']
  for (const d of rows) {
    const assumptions = await many<{ statement: string; status: string; confidence: number }>(c, `select s.statement, s.status, s.confidence from decision_assumptions da join assumptions s on s.id = da.assumption_id where da.decision_id = $1`, [d.id])
    const evidence = await many<{ title: string; url: string | null; stance: string }>(c, `select doc.title, doc.url, e.stance from evidence_links e join documents doc on doc.id = e.document_id where e.decision_id = $1`, [d.id])
    out.push(`${id ? '#' : '##'} ${d.title}`, '')
    out.push(`- **Status:** ${d.status}`, `- **Decided:** ${d.decided_at ?? 'undated'}`, `- **Owner:** ${d.owner ?? '-'}`, `- **Area:** ${d.area ?? '-'}`, '')
    if (d.context) out.push('### Context', '', d.context, '')
    if (d.options.length) {
      out.push('### Options considered', '')
      for (const o of d.options) out.push(`- **${o.title}**${o.description ? `: ${o.description}` : ''}${o.pros ? ` (Pros: ${o.pros})` : ''}${o.cons ? ` (Cons: ${o.cons})` : ''}`)
      out.push('')
    }
    if (d.choice) out.push('### Choice', '', d.choice, '')
    if (d.rationale) out.push('### Rationale', '', d.rationale, '')
    if (assumptions.length) {
      out.push('### Assumptions', '')
      for (const a of assumptions) out.push(`- ${a.statement} _(${a.status.replace('_', ' ')}, ${Math.round(a.confidence * 100)}% confidence)_`)
      out.push('')
    }
    if (evidence.length) {
      out.push('### Evidence', '')
      for (const e of evidence) out.push(`- ${e.url ? `[${e.title}](${e.url})` : e.title} (${e.stance})`)
      out.push('')
    }
    if (!id) out.push('---', '')
  }
  return { title: id ? rows[0]!.title : `Decision log - ${ws?.name ?? 'workspace'}`, md: out.join('\n') }
}

/** Full workspace backup as JSON (no credentials, no keys, no password hashes). */
export async function workspaceBackup(c: Queryable) {
  const ws = await maybeOne<{ id: string; name: string; slug: string; created_at: string }>(c, `select id, name, slug, created_at::text from workspaces where id = nullif(current_setting('app.workspace_id', true), '')::uuid`)
  const q = (sql: string) => many<Record<string, unknown>>(c, sql)
  return {
    format: 'productlore-workspace-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: ws,
    productAreas: await q(`select id, name, slug, description from product_areas`),
    decisions: await q(`select id, title, context, options, choice, rationale, status, decided_at, area_id, owner_id, created_at from decisions`),
    assumptions: await q(`select id, statement, confidence, review_date, invalidation_signals, status, last_validated_at, area_id, owner_id from assumptions`),
    decisionAssumptions: await q(`select decision_id, assumption_id from decision_assumptions`),
    experiments: await q(`select id, title, kind, hypothesis, status, start_date, end_date, decision_id, area_id, notes from experiments`),
    metrics: await q(`select experiment_id, name, unit, direction, baseline, predicted, actual from experiment_metrics`),
    learnings: await q(`select id, title, summary, body, status, experiment_id, published_at from learnings where status = 'published'`),
    tasks: await q(`select id, key, title, description, status, priority, due_date, estimate, labels, decision_id, assumption_id, experiment_id, area_id from tasks`),
    sources: await q(`select id, source_type, title, url, author, source_created_at, content, area_id from documents where risk_score < 0.7`),
    meetings: await q(`select id, title, transcript, attendees, started_at, ended_at from meetings`),
  }
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

/** Minimal Markdown -> HTML for the print view (headings, lists, bold, italics, links). Input is escaped first. */
export function markdownToHtml(md: string) {
  const lines = escapeHtml(md).split('\n')
  const out: string[] = []
  let list = false
  for (const l of lines) {
    const inline = (t: string) =>
      t
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/_(.+?)_/g, '<em>$1</em>')
        .replace(/\[(.+?)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    if (/^- /.test(l)) {
      if (!list) out.push('<ul>')
      list = true
      out.push(`<li>${inline(l.slice(2))}</li>`)
      continue
    }
    if (list) {
      out.push('</ul>')
      list = false
    }
    const h = /^(#{1,3}) (.*)$/.exec(l)
    if (h) out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`)
    else if (l === '---') out.push('<hr>')
    else if (l.trim()) out.push(`<p>${inline(l)}</p>`)
  }
  if (list) out.push('</ul>')
  return out.join('\n')
}
