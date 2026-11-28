/**
 * Cycles (sprints). A cycle is a date range with a points capacity. Tasks are
 * planned into it; scope, completion and burndown are derived from the tasks
 * themselves (estimate + completed_at), so there is no separate bookkeeping
 * that can drift.
 */
import { z } from 'zod'
import { today as appToday } from '@/lib/dates'
import { type Queryable, many, maybeOne, one } from '@/lib/db'
import { audit } from './audit'
import type { Actor } from './records'

export interface CycleRow {
  id: string
  number: number
  name: string
  goal: string
  start_date: string
  end_date: string
  capacity: number | null
  status: 'planned' | 'active' | 'completed'
  tasks: number
  done: number
  points: number
  done_points: number
}

export const cycleSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    goal: z.string().trim().max(500).default(''),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    capacity: z.preprocess((v) => (v === '' || v === undefined || v === null ? null : Number(v)), z.number().int().min(0).max(1000).nullable()).default(null),
  })
  .refine((c) => c.endDate > c.startDate, { message: 'End date must be after the start date', path: ['endDate'] })

const SELECT = `select c.id, c.number, c.name, c.goal, c.start_date::text, c.end_date::text, c.capacity, c.status,
  count(t.id)::int as tasks, count(t.id) filter (where t.status = 'done')::int as done,
  coalesce(sum(coalesce(t.estimate, 1)) filter (where t.status <> 'cancelled'), 0)::int as points,
  coalesce(sum(coalesce(t.estimate, 1)) filter (where t.status = 'done'), 0)::int as done_points
  from cycles c left join tasks t on t.cycle_id = c.id`

export const listCycles = (c: Queryable) => many<CycleRow>(c, `${SELECT} group by c.id order by c.start_date desc`)
export const getCycle = (c: Queryable, id: string) => maybeOne<CycleRow>(c, `${SELECT} where c.id = $1 group by c.id`, [id])

/** The active cycle, or the next planned one. */
export const currentCycle = (c: Queryable) =>
  maybeOne<CycleRow>(c, `${SELECT} where c.status <> 'completed' group by c.id order by (c.status = 'active') desc, c.start_date limit 1`)

export async function saveCycle(c: Queryable, actor: Actor, raw: z.input<typeof cycleSchema>, id?: string) {
  const v = cycleSchema.parse(raw)
  if (id) {
    await c.query(`update cycles set name = $2, goal = $3, start_date = $4, end_date = $5, capacity = $6 where id = $1`, [id, v.name, v.goal, v.startDate, v.endDate, v.capacity])
    return id
  }
  const next = await one<{ n: number }>(c, `select coalesce(max(number), 0) + 1 as n from cycles where workspace_id = $1`, [actor.workspaceId])
  const r = await one<{ id: string }>(
    c,
    `insert into cycles (workspace_id, number, name, goal, start_date, end_date, capacity, status, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, case when $5::date <= current_date and $6::date >= current_date then 'active' else 'planned' end, $8) returning id`,
    [actor.workspaceId, next.n, v.name, v.goal, v.startDate, v.endDate, v.capacity, actor.userId],
  )
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'cycle.created', entity: 'cycle', entityId: r.id, data: { title: v.name } })
  return r.id
}

export async function startCycle(c: Queryable, actor: Actor, id: string) {
  await c.query(`update cycles set status = 'planned' where status = 'active' and id <> $1`, [id])
  await c.query(`update cycles set status = 'active' where id = $1`, [id])
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'cycle.started', entity: 'cycle', entityId: id })
}

/** Completes a cycle; unfinished tasks roll over to `rollTo` (another cycle) or back to the backlog. */
export async function completeCycle(c: Queryable, actor: Actor, id: string, rollTo: string | null) {
  const r = await c.query(`update tasks set cycle_id = $2 where cycle_id = $1 and status not in ('done', 'cancelled')`, [id, rollTo])
  await c.query(`update cycles set status = 'completed', completed_at = now() where id = $1`, [id])
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'cycle.completed', entity: 'cycle', entityId: id, data: { rolledOver: r.rowCount } })
  return r.rowCount ?? 0
}

export async function assignToCycle(c: Queryable, taskIds: string[], cycleId: string | null) {
  await c.query(`update tasks set cycle_id = $2, updated_at = now() where id = any($1)`, [taskIds, cycleId])
}

/**
 * Burndown: remaining points at the end of each day of the cycle, plus the
 * ideal straight line. Points = task estimate (unestimated tasks count as 1).
 */
export async function burndown(c: Queryable, cycle: CycleRow, today = appToday()) {
  const tasks = await many<{ points: number; completed: string | null; status: string }>(
    c,
    `select coalesce(estimate, 1) as points, completed_at::date::text as completed, status from tasks where cycle_id = $1 and status <> 'cancelled'`,
    [cycle.id],
  )
  const total = tasks.reduce((s, t) => s + t.points, 0)
  const days: string[] = []
  for (let d = new Date(`${cycle.start_date}T00:00:00Z`); d <= new Date(`${cycle.end_date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10))
  const n = Math.max(1, days.length - 1)
  return {
    total,
    points: days.map((day, i) => ({
      day,
      ideal: Math.round((total - (total * i) / n) * 10) / 10,
      remaining: day > today ? null : total - tasks.filter((t) => t.status === 'done' && t.completed && t.completed <= day).reduce((s, t) => s + t.points, 0),
    })),
  }
}

/** Points completed per finished cycle (velocity), most recent last. */
export const velocity = (c: Queryable) =>
  many<{ name: string; done_points: number; points: number }>(
    c,
    `select c.name, coalesce(sum(coalesce(t.estimate, 1)) filter (where t.status = 'done'), 0)::int as done_points,
            coalesce(sum(coalesce(t.estimate, 1)) filter (where t.status <> 'cancelled'), 0)::int as points
     from cycles c left join tasks t on t.cycle_id = c.id where c.status = 'completed' group by c.id order by c.end_date desc limit 6`,
  ).then((r) => r.reverse())
