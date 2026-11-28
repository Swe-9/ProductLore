/**
 * Native work management. Tasks are first-class records linked to the
 * decision / assumption / experiment / meeting that produced them, so the
 * "why" is never more than one click away (the main gap in standalone
 * trackers like Jira or Linear, where rationale lives in other tools).
 */
import { z } from 'zod'
import { type Queryable, many, maybeOne, one } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { audit } from './audit'
import type { Actor } from './records'

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'] as const
export const TASK_PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

const optUuid = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.string().uuid().nullable())
const optDate = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable())

export const taskSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(10_000).default(''),
  status: z.enum(TASK_STATUSES).default('todo'),
  priority: z.enum(TASK_PRIORITIES).default('medium'),
  assigneeId: optUuid.default(null),
  dueDate: optDate.default(null),
  estimate: z.preprocess((v) => (v === '' || v === undefined || v === null ? null : Number(v)), z.number().int().min(0).max(100).nullable()).default(null),
  areaId: optUuid.default(null),
  decisionId: optUuid.default(null),
  assumptionId: optUuid.default(null),
  experimentId: optUuid.default(null),
  meetingId: optUuid.default(null),
  cycleId: optUuid.default(null),
  startDate: optDate.default(null),
  labels: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
})
export type TaskInput = z.input<typeof taskSchema>

export interface TaskRow {
  id: string
  key: number
  title: string
  description: string
  status: TaskStatus
  priority: (typeof TASK_PRIORITIES)[number]
  assignee_id: string | null
  assignee_name: string | null
  due_date: string | null
  estimate: number | null
  area_id: string | null
  area_name: string | null
  decision_id: string | null
  decision_title: string | null
  assumption_id: string | null
  assumption_statement: string | null
  assumption_status: string | null
  experiment_id: string | null
  experiment_title: string | null
  meeting_id: string | null
  cycle_id: string | null
  cycle_name: string | null
  start_date: string | null
  external_source: 'linear' | 'jira' | null
  external_key: string | null
  external_url: string | null
  comment_count: number
  labels: string[]
  position: number
  blocked_by: number
  /** Every linked blocker (open or closed) so the editor can preserve them. */
  blocked_by_ids: string[]
  created_at: string
  completed_at: string | null
}

const SELECT = `select t.id, t.key, t.title, t.description, t.status, t.priority, t.assignee_id, u.name as assignee_name, t.due_date::text,
  t.estimate, t.area_id, a.name as area_name, t.decision_id, d.title as decision_title, t.assumption_id, s.statement as assumption_statement,
  s.status as assumption_status, t.experiment_id, e.title as experiment_title, t.meeting_id, t.cycle_id, cy.name as cycle_name, t.start_date::text,
  t.external_source, t.external_key, t.external_url, (select count(*)::int from comments m where m.target = 'task' and m.target_id = t.id) as comment_count, t.labels, t.position,
  (select count(*)::int from task_links l join tasks b on b.id = l.blocked_by_id where l.task_id = t.id and b.status not in ('done', 'cancelled')) as blocked_by,
  coalesce((select array_agg(l.blocked_by_id::text) from task_links l where l.task_id = t.id), '{}') as blocked_by_ids,
  t.created_at::text, t.completed_at::text
  from tasks t left join users u on u.id = t.assignee_id left join product_areas a on a.id = t.area_id
  left join decisions d on d.id = t.decision_id left join assumptions s on s.id = t.assumption_id left join experiments e on e.id = t.experiment_id
  left join cycles cy on cy.id = t.cycle_id`

export function listTasks(c: Queryable, f: { status?: string; assignee?: string; areaId?: string; decisionId?: string; q?: string; cycleId?: string | null } = {}) {
  return many<TaskRow>(
    c,
    `${SELECT} where ($1::text is null or t.status = $1) and ($2::uuid is null or t.assignee_id = $2) and ($3::uuid is null or t.area_id = $3)
       and ($4::uuid is null or t.decision_id = $4) and ($5::text is null or t.title ilike '%' || $5 || '%')
       and ($6::text is null or ($6 = 'none' and t.cycle_id is null) or t.cycle_id::text = $6)
     order by t.position, t.key`,
    [f.status || null, f.assignee || null, f.areaId || null, f.decisionId || null, f.q || null, f.cycleId === undefined ? null : (f.cycleId ?? 'none')],
  )
}

export const getTask = (c: Queryable, id: string) => maybeOne<TaskRow>(c, `${SELECT} where t.id = $1`, [id])

export async function saveTask(c: Queryable, actor: Actor, raw: TaskInput, id?: string): Promise<string> {
  const t = taskSchema.parse(raw)
  if (id) {
    const r = await c.query(
      `update tasks set title=$2, description=$3, status=$4, priority=$5, assignee_id=$6, due_date=$7, estimate=$8, area_id=$9, decision_id=$10,
         assumption_id=$11, experiment_id=$12, labels=$13, cycle_id=$14, start_date=$15, updated_at=now(),
         completed_at = case when $4 = 'done' and completed_at is null then now() when $4 <> 'done' then null else completed_at end
       where id=$1`,
      [id, t.title, t.description, t.status, t.priority, t.assigneeId, t.dueDate, t.estimate, t.areaId, t.decisionId, t.assumptionId, t.experimentId, t.labels, t.cycleId, t.startDate],
    )
    if (!r.rowCount) throw new Error('Task not found')
    await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'task.updated', entity: 'task', entityId: id, data: { title: t.title } })
    return id
  }
  const next = await one<{ key: number; pos: number }>(
    c,
    `select coalesce(max(key), 0) + 1 as key, coalesce(max(position), 0) + 1 as pos from tasks where workspace_id = $1`,
    [actor.workspaceId],
  )
  const r = await one<{ id: string }>(
    c,
    `insert into tasks (workspace_id, key, title, description, status, priority, assignee_id, due_date, estimate, area_id, decision_id, assumption_id, experiment_id, meeting_id, labels, position, created_by, cycle_id, start_date, completed_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19, case when $5 = 'done' then now() end) returning id`,
    [actor.workspaceId, next.key, t.title, t.description, t.status, t.priority, t.assigneeId, t.dueDate, t.estimate, t.areaId, t.decisionId, t.assumptionId, t.experimentId, t.meetingId, t.labels, next.pos, actor.userId, t.cycleId, t.startDate],
  )
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'task.created', entity: 'task', entityId: r.id, data: { title: t.title } })
  return r.id
}

/** Drag-and-drop move: new status and position between neighbours. */
export async function moveTask(c: Queryable, actor: Actor, id: string, status: TaskStatus, position: number) {
  z.enum(TASK_STATUSES).parse(status)
  const r = await c.query(
    `update tasks set status = $2, position = $3, updated_at = now(),
       completed_at = case when $2 = 'done' and completed_at is null then now() when $2 <> 'done' then null else completed_at end
     where id = $1 returning title`,
    [z.string().uuid().parse(id), status, z.number().finite().parse(position)],
  )
  if (!r.rowCount) throw new Error('Task not found')
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'task.moved', entity: 'task', entityId: id, data: { status, title: (r.rows[0] as { title: string }).title } })
}

export async function setBlockedBy(c: Queryable, actor: Actor, taskId: string, blockedByIds: string[]) {
  await c.query(`delete from task_links where task_id = $1`, [taskId])
  for (const b of new Set(blockedByIds.filter((x) => x !== taskId))) {
    await c.query(`insert into task_links (workspace_id, task_id, blocked_by_id) values ($1, $2, $3) on conflict do nothing`, [actor.workspaceId, taskId, b])
  }
}

export function taskCounts(c: Queryable) {
  return maybeOne<{ open: number; overdue: number; done_7d: number; blocked: number }>(
    c,
    `select count(*) filter (where status not in ('done','cancelled'))::int as open,
            count(*) filter (where status not in ('done','cancelled') and due_date < current_date)::int as overdue,
            count(*) filter (where status = 'done' and completed_at > now() - interval '7 days')::int as done_7d,
            count(*) filter (where status not in ('done','cancelled') and exists (select 1 from task_links l join tasks b on b.id = l.blocked_by_id where l.task_id = tasks.id and b.status not in ('done','cancelled')))::int as blocked
     from tasks`,
  )
}

/** If a task mirrors a Linear / Jira issue, push the local change soon (debounced per connector). */
export async function queuePushIfSynced(c: Queryable, workspaceId: string, taskId: string) {
  const r = await maybeOne<{ connector_id: string | null }>(c, `select connector_id from tasks where id = $1 and external_id is not null`, [taskId])
  if (r?.connector_id) await enqueue(c, workspaceId, 'connector.sync', { connectorId: r.connector_id }, { dedupeKey: `sync:${r.connector_id}`, priority: 50, runAt: new Date(Date.now() + 5_000) })
}

/** Roadmap: set a task's start and due dates (drag on the timeline). */
export async function scheduleTask(c: Queryable, actor: Actor, id: string, start: string | null, due: string | null) {
  const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()
  const s = d.parse(start)
  const e = d.parse(due)
  if (s && e && s > e) throw new Error('Start must be before the due date')
  const r = await c.query(`update tasks set start_date = $2, due_date = $3, updated_at = now() where id = $1`, [z.string().uuid().parse(id), s, e])
  if (!r.rowCount) throw new Error('Task not found')
  await queuePushIfSynced(c, actor.workspaceId, id)
}
