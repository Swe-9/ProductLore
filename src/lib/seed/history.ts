/**
 * Realistic activity history for the demo workspaces, derived from the records
 * they already contain (decisions, assumptions, experiments, tasks, cycles,
 * meetings, learnings, briefs, sources): who logged, edited, re-validated,
 * linked, planned, moved, reviewed, invited and synced what, and when. Written
 * as append-only audit events through the owner connection (seed only), with
 * times backdated around each record's real date. Idempotent: a workspace that
 * already has `history: true` events is skipped.
 */
import { many, maybeOne, withOwner } from '@/lib/db'

interface Person {
  id: string
  name: string
  role: string
}

/** Deterministic pseudo-random numbers (stable across runs). */
function rng(seed: string) {
  let h = 2166136261
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

const DAY = 86_400_000

export async function addHistory(workspaceId: string, log: (m: string) => void = console.log) {
  await withOwner(async (c) => {
    const done = await maybeOne<{ n: number }>(c, `select count(*)::int as n from audit_events where workspace_id = $1 and data->>'history' = 'true'`, [workspaceId])
    if (done?.n) return
    const ws = await maybeOne<{ name: string; created: string }>(
      c,
      `select w.name, coalesce((select min(created_at) from audit_events a where a.workspace_id = w.id and a.action = 'workspace.created'), w.created_at)::text as created from workspaces w where w.id = $1`,
      [workspaceId],
    )
    if (!ws) return
    const people = await many<Person>(
      c,
      `select u.id, u.name, m.role from memberships m join users u on u.id = m.user_id where m.workspace_id = $1 and u.email like '%.example' and u.email <> 'explore@productlore.example' order by m.created_at`,
      [workspaceId],
    )
    const owner = people.find((p) => p.role === 'owner') ?? people[0]
    if (!owner) return
    const writers = people.filter((p) => p.role === 'owner' || p.role === 'editor' || p.role === 'admin')
    const r = rng(workspaceId)
    const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!
    const start = Date.parse(ws.created)
    const now = Date.now() - 2 * 3_600_000
    // Working hours, Mon-Fri, IST (UTC+5:30): 09:30-19:00 local.
    const at = (ms: number) => {
      let t = Math.min(now, Math.max(start + 3_600_000, ms))
      const d = new Date(t)
      const dow = d.getUTCDay()
      if (dow === 0) t -= 2 * DAY
      if (dow === 6) t -= DAY
      const day = Math.floor((t + 5.5 * 3_600_000) / DAY) * DAY - 5.5 * 3_600_000
      const minutes = 9.5 * 60 + Math.floor(r() * 9.5 * 60)
      t = Math.min(now, Math.max(start + 3_600_000, day + minutes * 60_000))
      return new Date(t).toISOString()
    }
    const events: [string, string | null, string, string, string | null, Record<string, unknown>][] = []
    const add = (time: number, actor: string | null, action: string, entity: string, entityId: string | null, data: Record<string, unknown> = {}) => events.push([at(time), actor, action, entity, entityId, { ...data, history: true }])

    // Team: invitations and joins in the first weeks.
    let t = start
    for (const p of people) {
      if (p.id === owner.id) continue
      t += (1 + r() * 4) * DAY
      add(t, owner.id, 'member.invited', 'membership', p.id, { email: `${p.name.split(' ')[0]!.toLowerCase()}@…`, role: p.role })
      add(t + 0.2 * DAY, p.id, 'member.joined', 'membership', p.id, { role: p.role })
    }
    const areas = await many<{ id: string; name: string }>(c, `select id, name from product_areas where workspace_id = $1 and name <> 'General' order by created_at`, [workspaceId])
    areas.forEach((a, i) => add(start + (0.1 + i * 0.05) * DAY, owner.id, 'area.created', 'product_area', a.id, { name: a.name }))
    add(start + 0.3 * DAY, owner.id, 'workspace.updated', 'workspace', workspaceId)
    const conns = await many<{ id: string; name: string; kind: string }>(c, `select id, name, kind from connectors where workspace_id = $1`, [workspaceId])
    conns.forEach((k, i) => add(start + (0.6 + i * 0.4) * DAY, owner.id, 'connector.created', 'connector', k.id, { name: k.name, kind: k.kind }))

    // Decisions: drafted, discussed, edited, decided, sometimes revisited.
    const decisions = await many<{ id: string; title: string; decided_at: string | null; status: string; owner_id: string | null }>(
      c,
      `select id, title, decided_at::text, status, owner_id from decisions where workspace_id = $1`,
      [workspaceId],
    )
    for (const d of decisions) {
      const when = d.decided_at ? Date.parse(`${d.decided_at}T10:00:00Z`) : now - 7 * DAY
      const by = people.find((p) => p.id === d.owner_id) ?? owner
      add(when - 3 * DAY, by.id, 'decision.updated', 'decision', d.id, { title: d.title, status: 'proposed' })
      add(when - 1 * DAY, pick(writers).id, 'comment.added', 'decision', d.id, { title: d.title })
      if (d.status !== 'proposed') add(when + 0.1 * DAY, by.id, 'decision.updated', 'decision', d.id, { title: d.title, status: 'decided' })
      if (d.status === 'revisit' || d.status === 'superseded') add(when + (40 + r() * 60) * DAY, by.id, 'decision.updated', 'decision', d.id, { title: d.title, status: d.status })
    }

    // Assumptions: added with their decision, re-validated over time.
    const assumptions = await many<{ id: string; statement: string; owner_id: string | null; last_validated_at: string | null; confidence: number }>(
      c,
      `select id, statement, owner_id, last_validated_at::text, confidence from assumptions where workspace_id = $1`,
      [workspaceId],
    )
    for (const a of assumptions) {
      const by = people.find((p) => p.id === a.owner_id) ?? owner
      const lv = a.last_validated_at ? Date.parse(a.last_validated_at) : now - 30 * DAY
      add(lv - (60 + r() * 40) * DAY, by.id, 'assumption.updated', 'assumption', a.id, { title: a.statement })
      add(lv, by.id, 'assumption.revalidated', 'assumption', a.id, { title: a.statement, confidence: a.confidence })
    }
    // The watcher runs often; keep the visible history to weekly sweeps.
    for (let w = start + 10 * DAY; w < now - 2 * DAY; w += 7 * DAY) add(w, null, 'assumptions.watch', 'workspace', workspaceId, { assumptionsChecked: assumptions.length, flagsCreated: 0 })

    // Experiments: planned, started, completed.
    const exps = await many<{ id: string; title: string; status: string; start_date: string | null; end_date: string | null; owner_id: string | null }>(
      c,
      `select id, title, status, start_date::text, end_date::text, owner_id from experiments where workspace_id = $1`,
      [workspaceId],
    )
    for (const e of exps) {
      const by = people.find((p) => p.id === e.owner_id) ?? owner
      const s = e.start_date ? Date.parse(`${e.start_date}T10:00:00Z`) : now
      const en = e.end_date ? Date.parse(`${e.end_date}T10:00:00Z`) : now
      add(s - 6 * DAY, by.id, 'experiment.updated', 'experiment', e.id, { title: e.title, status: 'planned' })
      if (e.status !== 'planned') add(s, by.id, 'experiment.updated', 'experiment', e.id, { title: e.title, status: 'running' })
      if (e.status === 'completed') add(en + 1 * DAY, by.id, 'experiment.updated', 'experiment', e.id, { title: e.title, status: 'completed' })
    }

    // Tasks: picked up and completed by their assignees.
    const tasks = await many<{ id: string; title: string; status: string; assignee_id: string | null; start_date: string | null; completed_at: string | null; created_at: string }>(
      c,
      `select id, title, status, assignee_id, start_date::text, completed_at::text, created_at::text from tasks where workspace_id = $1 and external_id is null`,
      [workspaceId],
    )
    for (const k of tasks) {
      const by = people.find((p) => p.id === k.assignee_id) ?? pick(writers)
      const s = k.start_date ? Date.parse(`${k.start_date}T10:00:00Z`) : Date.parse(k.created_at)
      if (s > now) continue
      if (k.status !== 'backlog' && k.status !== 'todo') add(s, by.id, 'task.moved', 'task', k.id, { title: k.title, status: 'in_progress' })
      if (k.status === 'in_review') add(s + 2 * DAY, by.id, 'task.moved', 'task', k.id, { title: k.title, status: 'in_review' })
      if (k.completed_at) add(Date.parse(k.completed_at), by.id, 'task.moved', 'task', k.id, { title: k.title, status: 'done' })
    }

    // Cycles: created, started, completed.
    const cycles = await many<{ id: string; name: string; start_date: string; end_date: string; status: string }>(c, `select id, name, start_date::text, end_date::text, status from cycles where workspace_id = $1`, [workspaceId])
    for (const y of cycles) {
      const s = Date.parse(`${y.start_date}T10:00:00Z`)
      if (s - 3 * DAY > now) continue
      add(s - 3 * DAY, owner.id, 'cycle.created', 'cycle', y.id, { title: y.name })
      if (y.status !== 'planned') add(s, owner.id, 'cycle.started', 'cycle', y.id, { title: y.name })
      if (y.status === 'completed') add(Date.parse(`${y.end_date}T12:00:00Z`), owner.id, 'cycle.completed', 'cycle', y.id, { title: y.name, rolledOver: Math.floor(r() * 2) })
    }

    // Learnings and briefs: drafted by AI, reviewed by an editor.
    const reviews = await many<{ id: string; title: string; kind: string; status: string; created_at: string; reviewed_by: string | null }>(
      c,
      `select id, title, 'learning' as kind, status, created_at::text, reviewed_by from learnings where workspace_id = $1
       union all select id, title, 'brief', status, created_at::text, reviewed_by from briefs where workspace_id = $1`,
      [workspaceId],
    )
    for (const v of reviews) {
      if (v.status !== 'draft') continue
      add(Date.parse(v.created_at) - 2 * DAY, pick(writers).id, v.kind === 'learning' ? 'learning.edited' : 'comment.added', v.kind, v.id, { title: v.title })
    }

    // Questions asked over time.
    const qs = await many<{ question: string; user_id: string | null }>(c, `select question, user_id from qa_logs where workspace_id = $1 order by created_at limit 12`, [workspaceId])
    qs.forEach((q, i) => add(start + ((i + 1) / (qs.length + 1)) * (now - start), q.user_id ?? pick(people).id, 'question.asked', 'qa', null, { question: q.question }))

    // Sharing and exports now and then.
    const firstDecision = decisions.sort((a, b) => (a.decided_at ?? '').localeCompare(b.decided_at ?? ''))[0]
    if (firstDecision) add(now - (20 + r() * 30) * DAY, owner.id, 'share.created', 'share', null, { title: firstDecision.title, target: 'decision' })
    add(now - (45 + r() * 40) * DAY, owner.id, 'export.downloaded', 'workspace', workspaceId, { what: 'decision log', format: 'md' })
    add(now - (5 + r() * 10) * DAY, pick(writers).id, 'export.downloaded', 'workspace', workspaceId, { what: 'tasks', format: 'csv' })

    for (const e of events) {
      await c.query(`insert into audit_events (workspace_id, actor_id, action, entity, entity_id, data, created_at) values ($1, $2, $3, $4, $5, $6, $7)`, [workspaceId, e[1], e[2], e[3], e[4], e[5], e[0]])
    }
    log(`[seed] ${ws.name}: ${events.length} history events`)
  })
}
