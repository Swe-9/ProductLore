'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { scheduleExperimentAction, scheduleTaskAction } from '@/app/actions/workspace'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Diamond, FlaskConical, ListChecks, Rocket } from 'lucide-react'
import { Tooltip } from '@/components/ui/overlay'
import type { TimelineItem, TimelineLane } from '@/lib/timeline'
import { cn } from '@/lib/utils'

const DAY = 86_400_000
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`)

/** Status colors follow the common roadmap convention: done = green, in progress = blue, to do = gray. */
const BAR: Record<string, { bar: string; fill: string; label: string; dot: string }> = {
  completed: { bar: 'bg-success/18 border-success/45 text-success', fill: 'bg-success', label: 'Done', dot: 'bg-success' },
  running: { bar: 'bg-info/14 border-info/45 text-info', fill: 'bg-info', label: 'In progress', dot: 'bg-info' },
  planned: { bar: 'bg-muted border-border text-muted-foreground', fill: 'bg-muted-foreground/40', label: 'To do', dot: 'bg-muted-foreground/50' },
}
const MILESTONE: Record<string, string> = {
  decided: 'bg-primary border-primary',
  proposed: 'bg-primary/25 border-primary',
  revisit: 'bg-warning border-warning',
  superseded: 'bg-muted-foreground/50 border-muted-foreground/50',
}

function fmt(d: string) {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function months(from: number, to: number) {
  const out: { label: string; year: number; start: number; end: number }[] = []
  const d = new Date(from)
  d.setUTCDate(1)
  while (d.getTime() <= to) {
    const start = d.getTime()
    const next = new Date(d)
    next.setUTCMonth(d.getUTCMonth() + 1)
    out.push({ label: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), year: d.getUTCFullYear(), start, end: next.getTime() })
    d.setUTCMonth(d.getUTCMonth() + 1)
  }
  return out
}

/**
 * Roadmap timeline in the style of project-tracking tools: a fixed left column
 * of swimlanes (product areas) with completion bars, a month header, a "today"
 * line, experiment/launch bars with status colors and progress fill, and
 * decisions as milestone diamonds.
 */
export function ProjectTimeline({ lanes, from, to, today, compact, editable = false }: { lanes: TimelineLane[]; from: string; to: string; today: string; compact?: boolean; editable?: boolean }) {
  const router = useRouter()
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [show, setShow] = useState<'all' | 'work' | 'tasks' | 'decisions'>('all')
  const [zoom, setZoom] = useState<'fit' | 'months'>(compact ? 'fit' : 'months')
  const scroller = useRef<HTMLDivElement>(null)
  const range = useMemo(() => {
    const start = new Date(toMs(from))
    start.setUTCDate(1)
    const end = new Date(toMs(to))
    end.setUTCMonth(end.getUTCMonth() + 1, 1)
    return { start: start.getTime(), end: end.getTime() }
  }, [from, to])
  const span = range.end - range.start
  const pos = (d: string) => ((toMs(d) - range.start) / span) * 100
  const cols = months(range.start, range.end - 1)
  const todayMs = toMs(today)
  const todayPct = ((todayMs - range.start) / span) * 100
  const minWidth = zoom === 'fit' ? 560 : Math.max(640, cols.length * 120)
  // Like roadmap tools, open scrolled so that today is in view.
  useEffect(() => {
    const el = scroller.current
    if (!el || zoom === 'fit') return
    el.scrollLeft = Math.max(0, (el.scrollWidth * todayPct) / 100 - el.clientWidth * 0.6)
  }, [zoom, todayPct])

  const schedule = async (item: TimelineItem, start: string, end: string) => {
    const r = item.kind === 'task' ? await scheduleTaskAction(item.id, start, end) : await scheduleExperimentAction(item.id, start, end)
    if (r.error) {
      toast.error(r.error)
      return false
    }
    toast.success(`Rescheduled: ${fmt(start)} → ${fmt(end)}`)
    router.refresh()
    return true
  }
  const filtered = lanes.map((l) => ({ ...l, items: l.items.filter((i) => show === 'all' || (show === 'decisions' ? i.kind === 'decision' : show === 'tasks' ? i.kind === 'task' : i.kind === 'experiment' || i.kind === 'launch')) }))
  const totals = lanes.reduce((a, l) => ({ done: a.done + l.done, total: a.total + l.total }), { done: 0, total: 0 })

  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg border bg-card p-0.5 text-[13px] shadow-xs" role="radiogroup" aria-label="Show">
          {(
            [
              ['all', 'Everything'],
              ['work', 'Experiments & launches'],
              ['tasks', 'Tasks'],
              ['decisions', 'Decisions'],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={show === v}
              onClick={() => setShow(v)}
              className={cn('cursor-pointer rounded-md px-2.5 py-1 transition', show === v ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-0.5 rounded-lg border bg-card p-0.5 shadow-xs" role="radiogroup" aria-label="Zoom">
            {(
              [
                ['months', 'Months'],
                ['fit', 'Fit'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={zoom === v} onClick={() => setZoom(v)} className={cn('cursor-pointer rounded-md px-2 py-0.5 transition', zoom === v ? 'bg-accent font-medium text-foreground' : 'hover:text-foreground')}>
                {l}
              </button>
            ))}
          </span>
          {Object.entries(BAR).map(([k, v]) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className={cn('h-2 w-4 rounded-sm', v.dot)} /> {v.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rotate-45 rounded-[2px] bg-primary" /> Decision
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-0.5 bg-destructive" /> Today
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <div className="flex">
          {/* Left: swimlane names (sticky) */}
          <div className="z-10 w-40 shrink-0 border-r bg-card sm:w-56 lg:w-64">
            <div className="flex h-11 items-center justify-between border-b px-3 text-xs font-medium text-muted-foreground">
              <span>Product area</span>
              <span className="tabular-nums">
                {totals.done}/{totals.total} done
              </span>
            </div>
            {filtered.map((l) => {
              const open = !collapsed.has(l.id)
              const pct = l.total ? Math.round((l.done / l.total) * 100) : 0
              return (
                <div key={l.id} className="border-b last:border-b-0">
                  <button type="button" onClick={() => toggle(l.id)} className="flex h-12 w-full cursor-pointer items-center gap-2 px-3 text-left transition hover:bg-accent/50" aria-expanded={open}>
                    {open ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold">{l.name}</span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <span className="block h-full rounded-full bg-success transition-all" style={{ width: `${pct}%` }} />
                        </span>
                        <span className="text-[10px] tabular-nums text-muted-foreground">{pct}%</span>
                      </span>
                    </span>
                  </button>
                  {open
                    ? l.items.map((i) => (
                        <Link key={`${i.kind}-${i.id}`} href={i.href} className="group flex h-9 items-center gap-2 pl-9 pr-3 text-[12.5px] transition hover:bg-accent/50">
                          <ItemIcon item={i} />
                          <span className="min-w-0 flex-1 truncate group-hover:text-primary">{i.title}</span>
                        </Link>
                      ))
                    : null}
                </div>
              )
            })}
          </div>

          {/* Right: scrollable time grid */}
          <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto scroll-smooth">
            <div className="relative" style={{ minWidth }}>
              <div className="flex h-11 border-b">
                {cols.map((m, idx) => (
                  <div key={m.start} className="flex flex-col justify-center border-r px-2 last:border-r-0" style={{ width: `${((m.end - m.start) / span) * 100}%` }}>
                    <span className="truncate text-xs font-medium">{m.label}</span>
                    {idx === 0 || m.label === 'Jan' ? <span className="text-[10px] text-muted-foreground">{m.year}</span> : null}
                  </div>
                ))}
              </div>
              {/* month gridlines */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 top-11 flex">
                {cols.map((m) => (
                  <div key={m.start} className="h-full border-r border-dashed border-border/60 last:border-r-0" style={{ width: `${((m.end - m.start) / span) * 100}%` }} />
                ))}
              </div>
              {todayPct >= 0 && todayPct <= 100 ? (
                <div className="pointer-events-none absolute bottom-0 top-0 z-[5]" style={{ left: `${todayPct}%` }}>
                  <span className="absolute -top-0 left-1/2 -translate-x-1/2 rounded bg-destructive px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-destructive-foreground">Today</span>
                  <span className="absolute bottom-0 top-5 left-0 w-0.5 -translate-x-1/2 bg-destructive/80" />
                </div>
              ) : null}
              {filtered.map((l) => {
                const open = !collapsed.has(l.id)
                const work = l.items.filter((i) => i.kind !== 'decision')
                const laneStart = work.length ? work.reduce((a, i) => (i.start < a ? i.start : a), work[0]!.start) : null
                const laneEnd = work.length ? work.reduce((a, i) => (i.end > a ? i.end : a), work[0]!.end) : null
                return (
                  <div key={l.id} className="border-b last:border-b-0">
                    {/* lane summary row (like an epic bar) */}
                    <div className="relative h-12 bg-muted/20">
                      {laneStart && laneEnd ? (
                        <div
                          className="absolute top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-primary/15"
                          style={{ left: `${pos(laneStart)}%`, width: `${Math.max(0.8, pos(laneEnd) - pos(laneStart) + (DAY / span) * 100)}%` }}
                        >
                          <span className="block h-full rounded-full bg-primary/70" style={{ width: `${l.total ? (l.done / l.total) * 100 : 0}%` }} />
                        </div>
                      ) : null}
                      {!open
                        ? l.items
                            .filter((i) => i.kind === 'decision')
                            .map((i) => <Milestone key={i.id} item={i} left={pos(i.start)} small />)
                        : null}
                    </div>
                    {open ? l.items.map((i) => <Row key={`${i.kind}-${i.id}`} item={i} todayMs={todayMs} spanDays={span / DAY} editable={editable && (i.kind === 'task' || i.kind === 'experiment' || i.kind === 'launch')} onSchedule={schedule} left={pos(i.start)} width={Math.max(0.9, pos(i.end) - pos(i.start) + (DAY / span) * 100)} />) : null}
                  </div>
                )
              })}
              {filtered.every((l) => l.items.length === 0) ? <div className="p-8 text-center text-sm text-muted-foreground">Nothing on the timeline yet.</div> : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ItemIcon({ item }: { item: TimelineItem }) {
  if (item.kind === 'decision') return <Diamond className="size-3.5 shrink-0 text-primary" />
  if (item.kind === 'task') return <ListChecks className={cn('size-3.5 shrink-0', item.status === 'completed' ? 'text-success' : 'text-muted-foreground')} />
  if (item.status === 'completed') return <CheckCircle2 className="size-3.5 shrink-0 text-success" />
  if (item.kind === 'launch') return <Rocket className="size-3.5 shrink-0 text-info" />
  return <FlaskConical className="size-3.5 shrink-0 text-info" />
}

function addDays(d: string, n: number) {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

/**
 * A bar. In roadmap mode it can be dragged to move (keeps its length) or
 * resized from the right edge to change the end date; dates snap to days and
 * are saved when the pointer is released.
 */
function Row({ item, left, width, todayMs, spanDays, editable, onSchedule }: { item: TimelineItem; left: number; width: number; todayMs: number; spanDays: number; editable: boolean; onSchedule?: (item: TimelineItem, start: string, end: string) => Promise<boolean> }) {
  const [drag, setDrag] = useState<{ mode: 'move' | 'resize'; x: number; days: number; pd: number } | null>(null)
  const live = useRef<{ mode: 'move' | 'resize'; days: number } | null>(null)
  const track = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  if (item.kind === 'decision') {
    return (
      <div className="relative h-9">
        <Milestone item={item} left={left} />
      </div>
    )
  }
  const s = BAR[item.status] ?? BAR.planned!
  const p = item.progress
  const fill = item.status === 'completed' ? 100 : item.status === 'running' ? Math.max(8, Math.min(95, ((todayMs - toMs(item.start)) / Math.max(DAY, toMs(item.end) - toMs(item.start))) * 100)) : 0
  const canDrag = editable && !!onSchedule
  const days = drag?.days ?? 0
  const start = drag?.mode === 'move' ? addDays(item.start, days) : item.start
  const end = addDays(item.end, days)
  const pd = drag?.pd ?? 0
  const begin = (mode: 'move' | 'resize', e: React.PointerEvent) => {
    if (!canDrag || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    moved.current = false
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    live.current = { mode, days: 0 }
    setDrag({ mode, x: e.clientX, days: 0, pd: (track.current?.clientWidth ?? 600) / Math.max(1, spanDays) })
  }
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return
    const d = Math.round((e.clientX - drag.x) / Math.max(0.01, drag.pd))
    if (d !== drag.days) {
      moved.current = true
      const minLen = drag.mode === 'resize' ? -Math.round((toMs(item.end) - toMs(item.start)) / DAY) : -99999
      const days = Math.max(minLen, d)
      live.current = { mode: drag.mode, days }
      setDrag({ ...drag, days })
    }
  }
  const finish = async (e?: React.PointerEvent) => {
    e?.stopPropagation()
    const d = live.current
    live.current = null // guards against a second pointerup from the handle + bar
    setDrag(null)
    if (!d) return
    if (!d.days || !onSchedule) return
    await onSchedule(item, d.mode === 'move' ? addDays(item.start, d.days) : item.start, addDays(item.end, d.days))
  }
  const style = { left: `calc(${left}% + ${drag?.mode === 'move' ? days * pd : 0}px)`, width: `calc(${width}% + ${days * pd - (drag?.mode === 'move' ? days * pd : 0)}px)`, minWidth: 18 }
  return (
    <div ref={track} className="relative h-9">
      <Tooltip
        content={
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">{item.title}</span>
            <span>
              {fmt(start)} → {fmt(end)} · {s.label}
            </span>
            {p && p.total ? <span>{p.measured ? `${p.met}/${p.measured} metrics met prediction` : `${p.total} metrics predicted, not measured yet`}</span> : null}
            {item.owner ? <span>Owner: {item.owner}</span> : null}
            {canDrag ? <span className="text-muted-foreground">Drag to move · drag the right edge to change the end date</span> : null}
          </span>
        }
      >
        <Link
          href={item.href}
          draggable={false}
          onClick={(e) => {
            if (moved.current) {
              e.preventDefault()
              moved.current = false
            }
          }}
          onPointerDown={(e) => begin('move', e)}
          onPointerMove={onMove}
          onPointerUp={finish}
          onPointerCancel={() => setDrag(null)}
          className={cn(
            'absolute top-1.5 flex h-6 select-none items-center overflow-hidden rounded-md border text-[11px] font-medium shadow-xs transition-shadow hover:shadow-md',
            s.bar,
            item.kind === 'task' && 'rounded-full',
            canDrag && (drag ? 'cursor-grabbing shadow-lg ring-2 ring-primary/40' : 'cursor-grab'),
          )}
          style={style}
        >
          <span className={cn('absolute inset-y-0 left-0 opacity-25', s.fill)} style={{ width: `${fill}%` }} />
          <span className="relative truncate px-2">{item.title}</span>
          {canDrag ? (
            <span
              onPointerDown={(e) => begin('resize', e)}
              onPointerMove={onMove}
              onPointerUp={finish}
              className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-foreground/0 hover:bg-foreground/15"
              aria-hidden
            />
          ) : null}
        </Link>
      </Tooltip>
    </div>
  )
}

function Milestone({ item, left, small }: { item: TimelineItem; left: number; small?: boolean }) {
  return (
    <Tooltip
      content={
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{item.title}</span>
          <span>
            Decision · {fmt(item.start)} · {item.status}
          </span>
          {item.owner ? <span>Owner: {item.owner}</span> : null}
        </span>
      }
    >
      <Link
        href={item.href}
        aria-label={item.title}
        className={cn('absolute top-1/2 block -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] border-2 shadow-sm transition hover:scale-125', small ? 'size-2.5' : 'size-3.5', MILESTONE[item.status] ?? MILESTONE.decided)}
        style={{ left: `${left}%` }}
      />
    </Tooltip>
  )
}
