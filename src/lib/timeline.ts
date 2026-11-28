/**
 * Data for the project timeline (roadmap / Gantt view): experiments and
 * launches are bars from start to end date, decisions are milestones, grouped
 * into one swimlane per product area. Read through the caller's RLS client.
 */
import { addDays, today as appToday } from '@/lib/dates'
import { type Queryable, many } from '@/lib/db'

export interface TimelineItem {
  id: string
  kind: 'experiment' | 'launch' | 'decision' | 'task'
  title: string
  start: string
  end: string
  status: string
  owner: string | null
  href: string
  /** Experiments: metrics met / measured. */
  progress?: { met: number; measured: number; total: number }
}

export interface TimelineLane {
  id: string
  name: string
  items: TimelineItem[]
  done: number
  total: number
}

/**
 * `windowDays` (e.g. [-21, 56]) limits the timeline to items overlapping that
 * window around today and fixes the visible range to it (used on Home).
 */
export async function loadTimeline(c: Queryable, opts: { windowDays?: [number, number] } = {}): Promise<{ lanes: TimelineLane[]; from: string; to: string; today: string }> {
  const rows = await many<{
    id: string
    kind: string
    title: string
    start: string | null
    end: string | null
    status: string
    owner: string | null
    area_id: string | null
    area_name: string | null
    met: number
    measured: number
    total: number
  }>(
    c,
    `select e.id, e.kind, e.title, e.start_date::text as start, e.end_date::text as end, e.status, u.name as owner, e.area_id, a.name as area_name,
            (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null
               and ((m.direction = 'increase' and m.actual >= m.predicted) or (m.direction = 'decrease' and m.actual <= m.predicted))) as met,
            (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null) as measured,
            (select count(*)::int from experiment_metrics m where m.experiment_id = e.id) as total
     from experiments e left join users u on u.id = e.owner_id left join product_areas a on a.id = e.area_id
     union all
     select d.id, 'decision', d.title, d.decided_at::text, d.decided_at::text, d.status, u.name, d.area_id, a.name, 0, 0, 0
     from decisions d left join users u on u.id = d.owner_id left join product_areas a on a.id = d.area_id
     where d.decided_at is not null
     union all
     -- Scheduled tasks (start and/or due date). Status is mapped to the roadmap's done / in progress / to do.
     select t.id, 'task', t.title, coalesce(t.start_date, t.due_date)::text, coalesce(t.due_date, t.start_date)::text,
            case t.status when 'done' then 'completed' when 'in_progress' then 'running' when 'in_review' then 'running' else 'planned' end,
            u.name, coalesce(t.area_id, dd.area_id), coalesce(a.name, da.name), 0, 0, 0
     from tasks t left join users u on u.id = t.assignee_id left join product_areas a on a.id = t.area_id
     left join decisions dd on dd.id = t.decision_id left join product_areas da on da.id = dd.area_id
     where (t.start_date is not null or t.due_date is not null) and t.status <> 'cancelled'`,
  )
  const today = appToday()
  const lanes = new Map<string, TimelineLane>()
  for (const r of rows) {
    const start = r.start ?? today
    const end = r.end && r.end >= start ? r.end : start
    const key = r.area_id ?? 'none'
    if (!lanes.has(key)) lanes.set(key, { id: key, name: r.area_name ?? 'No product area', items: [], done: 0, total: 0 })
    const lane = lanes.get(key)!
    const isDecision = r.kind === 'decision'
    lane.items.push({
      id: r.id,
      kind: r.kind as TimelineItem['kind'],
      title: r.title,
      start,
      end,
      status: r.status,
      owner: r.owner,
      href: isDecision ? `/decisions/${r.id}` : r.kind === 'task' ? `/tasks?open=${r.id}` : `/experiments/${r.id}`,
      progress: isDecision ? undefined : { met: r.met, measured: r.measured, total: r.total },
    })
    if (r.kind === 'experiment' || r.kind === 'launch') {
      lane.total++
      if (r.status === 'completed') lane.done++
    }
  }
  const order = { experiment: 0, launch: 0, task: 1, decision: 2 }
  for (const l of lanes.values()) l.items.sort((a, b) => order[a.kind] - order[b.kind] || a.start.localeCompare(b.start))
  if (opts.windowDays) {
    const lo = addDays(today, opts.windowDays[0])
    const hi = addDays(today, opts.windowDays[1])
    const kept: TimelineLane[] = []
    for (const l of lanes.values()) {
      const items = l.items.filter((i) => i.end >= lo && i.start <= hi)
      if (!items.length) continue
      const work = items.filter((i) => i.kind === 'experiment' || i.kind === 'launch')
      kept.push({ ...l, items, total: work.length, done: work.filter((i) => i.status === 'completed').length })
    }
    return { lanes: kept.sort((a, b) => (a.items[0]?.start ?? '').localeCompare(b.items[0]?.start ?? '')), from: lo, to: hi, today }
  }
  const all = rows.flatMap((r) => [r.start, r.end]).filter((d): d is string => Boolean(d))
  const from = all.length ? all.reduce((a, b) => (a < b ? a : b)) : today
  const to = all.length ? all.reduce((a, b) => (a > b ? a : b)) : today
  return {
    lanes: [...lanes.values()].sort((a, b) => (a.items[0]?.start ?? '').localeCompare(b.items[0]?.start ?? '')),
    from: from < today ? from : today,
    to: to > today ? to : today,
    today,
  }
}
