/**
 * Blast radius: "if this decision or assumption changes, what else is
 * affected?" A breadth-first walk over the links Productlore already stores:
 *
 *   assumption -> decisions that rely on it (decision_assumptions)
 *   decision   -> its assumptions, experiments, tasks, published learnings,
 *                 later decisions in the same product area, evidence sources
 *   experiment -> tasks, retros
 *   task       -> tasks blocked by it
 *
 * Each node carries the path that reached it (so the UI can explain *why* it
 * is affected), a depth, and a severity derived from status (at-risk or
 * invalidated assumptions, in-flight work and open tasks weigh more).
 */
import type { Queryable } from '@/lib/db'
import { many, maybeOne } from '@/lib/db'

export type NodeKind = 'decision' | 'assumption' | 'experiment' | 'task' | 'learning' | 'document'
export interface BlastNode {
  key: string
  kind: NodeKind
  id: string
  title: string
  status: string
  depth: number
  via: string
  href: string
  severity: 'high' | 'medium' | 'low'
}
export interface BlastResult {
  root: BlastNode
  nodes: BlastNode[]
  edges: { from: string; to: string; label: string }[]
  summary: { total: number; decisions: number; assumptions: number; experiments: number; openTasks: number; learnings: number; sources: number; people: string[]; score: number }
}

const HREF: Record<NodeKind, (id: string) => string> = {
  decision: (id) => `/decisions/${id}`,
  assumption: (id) => `/assumptions/${id}`,
  experiment: (id) => `/experiments/${id}`,
  task: (id) => `/tasks?open=${id}`,
  learning: (id) => `/library/${id}`,
  document: (id) => `/sources/${id}`,
}

function severity(kind: NodeKind, status: string, depth: number): BlastNode['severity'] {
  if (kind === 'assumption' && (status === 'at_risk' || status === 'invalidated')) return 'high'
  if (kind === 'experiment' && (status === 'running' || status === 'planned')) return depth <= 1 ? 'high' : 'medium'
  if (kind === 'task' && !['done', 'cancelled'].includes(status)) return depth <= 1 ? 'high' : 'medium'
  if (kind === 'decision' && status !== 'superseded') return depth <= 1 ? 'medium' : 'low'
  return 'low'
}

type Row = { id: string; title: string; status: string; owner: string | null }

export async function blastRadius(c: Queryable, kind: 'decision' | 'assumption', id: string, maxDepth = 3): Promise<BlastResult | null> {
  const root =
    kind === 'decision'
      ? await maybeOne<Row & { area_id: string | null; decided_at: string | null }>(c, `select d.id, d.title, d.status, u.name as owner, d.area_id, d.decided_at::text from decisions d left join users u on u.id = d.owner_id where d.id = $1`, [id])
      : await maybeOne<Row>(c, `select s.id, s.statement as title, s.status, u.name as owner from assumptions s left join users u on u.id = s.owner_id where s.id = $1`, [id])
  if (!root) return null

  const nodes = new Map<string, BlastNode>()
  const edges: BlastResult['edges'] = []
  const people = new Set<string>()
  if (root.owner) people.add(root.owner)
  const rootNode: BlastNode = { key: `${kind}:${id}`, kind, id, title: root.title, status: root.status, depth: 0, via: '', href: HREF[kind](id), severity: 'high' }
  const queue: BlastNode[] = [rootNode]
  const seen = new Set([rootNode.key])

  const add = (from: BlastNode, k: NodeKind, r: Row, label: string) => {
    const key = `${k}:${r.id}`
    edges.push({ from: from.key, to: key, label })
    if (seen.has(key)) return
    seen.add(key)
    if (r.owner) people.add(r.owner)
    const n: BlastNode = { key, kind: k, id: r.id, title: r.title, status: r.status, depth: from.depth + 1, via: label, href: HREF[k](r.id), severity: severity(k, r.status, from.depth + 1) }
    nodes.set(key, n)
    if (n.depth < maxDepth && ['decision', 'assumption', 'experiment', 'task'].includes(k)) queue.push(n)
  }

  while (queue.length) {
    const n = queue.shift()!
    if (n.kind === 'assumption') {
      for (const r of await many<Row>(c, `select d.id, d.title, d.status, u.name as owner from decision_assumptions da join decisions d on d.id = da.decision_id left join users u on u.id = d.owner_id where da.assumption_id = $1`, [n.id])) add(n, 'decision', r, 'relies on this assumption')
      for (const r of await many<Row>(c, `select t.id, t.title, t.status, u.name as owner from tasks t left join users u on u.id = t.assignee_id where t.assumption_id = $1`, [n.id])) add(n, 'task', r, 'task depends on it')
    } else if (n.kind === 'decision') {
      for (const r of await many<Row>(c, `select s.id, s.statement as title, s.status, u.name as owner from decision_assumptions da join assumptions s on s.id = da.assumption_id left join users u on u.id = s.owner_id where da.decision_id = $1`, [n.id])) add(n, 'assumption', r, 'rests on')
      for (const r of await many<Row>(c, `select e.id, e.title, e.status, u.name as owner from experiments e left join users u on u.id = e.owner_id where e.decision_id = $1`, [n.id])) add(n, 'experiment', r, 'tested by')
      for (const r of await many<Row>(c, `select t.id, t.title, t.status, u.name as owner from tasks t left join users u on u.id = t.assignee_id where t.decision_id = $1`, [n.id])) add(n, 'task', r, 'implemented by')
      for (const r of await many<Row>(c, `select l.id, l.title, l.status::text, null as owner from learnings l join experiments e on e.id = l.experiment_id where e.decision_id = $1 and l.status = 'published'`, [n.id])) add(n, 'learning', r, 'retro learned from it')
      if (n.depth === 0) {
        for (const r of await many<Row>(c, `select d.id, d.title, 'evidence' as status, null as owner from evidence_links e join documents d on d.id = e.document_id where e.decision_id = $1 limit 8`, [n.id])) add(n, 'document', r, 'evidence')
        // Later decisions in the same area build on this one.
        const self = root as { area_id?: string | null; decided_at?: string | null }
        if (kind === 'decision' && self.area_id && self.decided_at) {
          for (const r of await many<Row>(
            c,
            `select d.id, d.title, d.status, u.name as owner from decisions d left join users u on u.id = d.owner_id
             where d.area_id = $1 and d.id <> $2 and d.decided_at > $3 and d.status <> 'superseded' order by d.decided_at limit 5`,
            [self.area_id, n.id, self.decided_at],
          ))
            add(n, 'decision', r, 'later decision in the same area')
        }
      }
    } else if (n.kind === 'experiment') {
      for (const r of await many<Row>(c, `select t.id, t.title, t.status, u.name as owner from tasks t left join users u on u.id = t.assignee_id where t.experiment_id = $1`, [n.id])) add(n, 'task', r, 'task for this experiment')
      for (const r of await many<Row>(c, `select id, title, status::text, null as owner from learnings where experiment_id = $1 and status = 'published'`, [n.id])) add(n, 'learning', r, 'retro')
    } else if (n.kind === 'task') {
      for (const r of await many<Row>(c, `select t.id, t.title, t.status, u.name as owner from task_links l join tasks t on t.id = l.task_id left join users u on u.id = t.assignee_id where l.blocked_by_id = $1`, [n.id])) add(n, 'task', r, 'blocked by this')
    }
  }

  const list = [...nodes.values()].sort((a, b) => a.depth - b.depth || { high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[b.severity])
  const count = (k: NodeKind, f?: (n: BlastNode) => boolean) => list.filter((n) => n.kind === k && (!f || f(n))).length
  const weight = { high: 3, medium: 2, low: 1 }
  const raw = list.reduce((s, n) => s + weight[n.severity] / n.depth, 0)
  return {
    root: rootNode,
    nodes: list,
    edges,
    summary: {
      total: list.length,
      decisions: count('decision'),
      assumptions: count('assumption'),
      experiments: count('experiment'),
      openTasks: count('task', (n) => !['done', 'cancelled'].includes(n.status)),
      learnings: count('learning'),
      sources: count('document'),
      people: [...people],
      score: Math.min(100, Math.round(raw * 8)),
    },
  }
}
