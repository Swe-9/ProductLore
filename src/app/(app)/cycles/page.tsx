import Link from 'next/link'
import { WorkTabs } from '@/components/tabs'
import { SquareKanban, CalendarRange, CheckCircle2, Gauge, Repeat, Target, TrendingUp } from 'lucide-react'
import { CycleControls, CycleForm, PlanTasks } from './cycle-client'
import { Burndown } from '@/components/burndown'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState, PageHeader, Progress } from '@/components/ui/misc'
import { Avatar } from '@/components/ui/overlay'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { today as appToday } from '@/lib/dates'
import { burndown, currentCycle, getCycle, listCycles, velocity } from '@/lib/services/cycles'
import { listTasks } from '@/lib/services/tasks'
import { cn } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

export const metadata = { title: 'Cycles' }

function fmt(d: string) {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

const STATUS_DOT: Record<string, string> = { backlog: 'bg-muted-foreground/40', todo: 'bg-muted-foreground', in_progress: 'bg-info', in_review: 'bg-warning', done: 'bg-success', cancelled: 'bg-muted' }

export default async function CyclesPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams
  const data = await tenantTx('viewer', async (c, ctx) => {
    const cycles = await listCycles(c)
    const cycle = (id && isUuid(id) ? await getCycle(c, id) : null) ?? (await currentCycle(c)) ?? cycles[0] ?? null
    return {
      cycles,
      cycle,
      tasks: cycle ? await listTasks(c, { cycleId: cycle.id }) : [],
      backlog: cycle ? (await listTasks(c, { cycleId: null })).filter((t) => t.status !== 'done' && t.status !== 'cancelled') : [],
      burn: cycle ? await burndown(c, cycle) : null,
      velocity: await velocity(c),
      canEdit: hasRole(ctx.role, 'editor'),
    }
  })
  const c = data.cycle
  const today = appToday()
  const avgVelocity = data.velocity.length ? Math.round(data.velocity.reduce((s, v) => s + v.done_points, 0) / data.velocity.length) : null

  return (
    <>
      <PageHeader icon={SquareKanban} title="Work" description="Plan and track the work: every task links to the decision behind it, organised into cycles and laid out on the roadmap." actions={data.canEdit ? <CycleForm /> : null} />
      <WorkTabs />
      {!c ? (
        <EmptyState icon={Repeat} title="No cycles yet" description="Create a one- or two-week cycle, set its capacity in points, and plan tasks from the backlog into it." action={data.canEdit ? <CycleForm label="Create first cycle" /> : null} />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-6">
            <Card>
              <CardContent className="flex flex-col gap-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-2">
                      <span className="text-lg font-semibold">{c.name}</span>
                      <Badge variant={c.status === 'active' ? 'info' : c.status === 'completed' ? 'muted' : 'outline'} dot>
                        {c.status}
                      </Badge>
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                      <CalendarRange className="size-4" /> {fmt(c.start_date)} – {fmt(c.end_date)}
                      {c.status !== 'completed' && c.end_date >= today ? ` · ${Math.max(0, Math.ceil((Date.parse(c.end_date) - Date.parse(today)) / 86_400_000))} days left` : ''}
                    </p>
                    {c.goal ? (
                      <p className="mt-2 flex items-start gap-1.5 text-sm">
                        <Target className="mt-0.5 size-4 shrink-0 text-primary" /> {c.goal}
                      </p>
                    ) : null}
                  </div>
                  {data.canEdit ? <CycleControls id={c.id} status={c.status} others={data.cycles.filter((x) => x.id !== c.id && x.status !== 'completed').map((x) => ({ id: x.id, name: x.name }))} openTasks={data.tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length} /> : null}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ['Scope', `${c.points} pts`, `${c.tasks} tasks`],
                    ['Completed', `${c.done_points} pts`, `${c.done} of ${c.tasks} tasks`],
                    ['Capacity', c.capacity === null ? '—' : `${c.capacity} pts`, c.capacity === null ? 'not set' : c.points > c.capacity ? `${c.points - c.capacity} pts over` : `${c.capacity - c.points} pts free`],
                    ['Progress', c.points ? `${Math.round((c.done_points / c.points) * 100)}%` : '0%', 'of points done'],
                  ].map(([l, v, s]) => (
                    <div key={l} className="rounded-lg border bg-muted/20 px-3 py-2.5">
                      <p className="text-[11px] text-muted-foreground">{l}</p>
                      <p className={cn('text-lg font-semibold tabular-nums', l === 'Capacity' && c.capacity !== null && c.points > c.capacity && 'text-destructive')}>{v}</p>
                      <p className="text-[11px] text-muted-foreground">{s}</p>
                    </div>
                  ))}
                </div>
                {c.capacity ? (
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
                      <span>Planned vs capacity</span>
                      <span>
                        {c.points} / {c.capacity} pts
                      </span>
                    </div>
                    <Progress value={Math.min(1, c.points / c.capacity)} tone={c.points > c.capacity ? 'warning' : 'brand'} />
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <TrendingUp className="size-4 text-primary" /> Burndown
                </CardTitle>
                <p className="text-xs text-muted-foreground">Remaining points each day (solid) against an even pace (dashed). Unestimated tasks count as 1 point.</p>
              </CardHeader>
              <CardContent>{data.burn && data.burn.total ? <Burndown points={data.burn.points} total={data.burn.total} /> : <p className="py-8 text-center text-sm text-muted-foreground">Plan tasks into this cycle to see the burndown.</p>}</CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm">Tasks in this cycle</CardTitle>
                {data.canEdit && c.status !== 'completed' ? <PlanTasks cycleId={c.id} backlog={data.backlog.map((t) => ({ id: t.id, key: t.key, title: t.title, estimate: t.estimate }))} /> : null}
              </CardHeader>
              <CardContent className="p-0">
                {data.tasks.length === 0 ? (
                  <p className="px-5 pb-5 text-sm text-muted-foreground">Nothing planned yet.</p>
                ) : (
                  <ul className="divide-y">
                    {data.tasks.map((t) => (
                      <li key={t.id}>
                        <Link href={`/tasks?open=${t.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm transition hover:bg-accent/40">
                          <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[t.status])} />
                          <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">#{t.key}</span>
                          <span className={cn('min-w-0 flex-1 truncate', t.status === 'done' && 'text-muted-foreground line-through')}>{t.title}</span>
                          {t.decision_title ? <span className="hidden max-w-56 truncate text-xs text-muted-foreground lg:block">{t.decision_title}</span> : null}
                          <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{t.estimate ?? 1} pt</span>
                          {t.assignee_name ? <Avatar name={t.assignee_name} userId={t.assignee_id} size="xs" className="ring-0" /> : <span className="size-5" />}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Gauge className="size-4 text-primary" /> Velocity
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.velocity.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Completed cycles show up here.</p>
                ) : (
                  <>
                    <p className="mb-3 text-xs text-muted-foreground">
                      Average <b className="text-foreground">{avgVelocity} pts</b> completed per cycle (grey = planned).
                    </p>
                    <div className="flex items-end gap-3">
                      {data.velocity.map((v) => {
                        const max = Math.max(...data.velocity.map((x) => Math.max(x.points, x.done_points)), 1)
                        return (
                          <div key={v.name} className="flex flex-1 flex-col items-center gap-1" title={`${v.name}: ${v.done_points} of ${v.points} pts`}>
                            <span className="text-[10px] font-medium tabular-nums">{v.done_points}</span>
                            <div className="relative w-full max-w-10" style={{ height: 88 }}>
                              <div className="absolute bottom-0 w-full rounded-t bg-muted" style={{ height: Math.max(2, (v.points / max) * 88) }} />
                              <div className="absolute bottom-0 w-full rounded-t bg-primary" style={{ height: Math.max(2, (v.done_points / max) * 88) }} />
                            </div>
                            <span className="truncate text-[10px] text-muted-foreground">{v.name}</span>
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">All cycles</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1 px-3">
                {data.cycles.map((x) => (
                  <Link key={x.id} href={`/cycles?id=${x.id}`} className={cn('flex items-center gap-2 rounded-lg px-2 py-2 text-[13px] transition hover:bg-accent/50', x.id === c.id && 'bg-accent/60')}>
                    {x.status === 'completed' ? <CheckCircle2 className="size-3.5 text-success" /> : <span className={cn('size-2 rounded-full', x.status === 'active' ? 'bg-info' : 'bg-muted-foreground/40')} />}
                    <span className="min-w-0 flex-1 truncate">{x.name}</span>
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {x.done_points}/{x.points}
                    </span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </>
  )
}
