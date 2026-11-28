'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useRef, useState } from 'react'
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FlaskConical, ListChecks, Rocket } from 'lucide-react'
import { toast } from 'sonner'
import { scheduleExperimentAction, scheduleTaskAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/overlay'
import type { TimelineItem } from '@/lib/timeline'
import { cn } from '@/lib/utils'

export type StripItem = TimelineItem & { lane: string }
export interface StripCycle {
  id: string
  name: string
  start: string
  end: string
  status: string
}

const DAY = 86_400_000
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
const add = (d: string, n: number) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10)
const diff = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY)
const weekday = (d: string) => new Date(ms(d)).getUTCDay() // 0 = Sun
const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(ms(d)).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o })
const short = (d: string) => f(d, { day: 'numeric', month: 'short' })
const full = (d: string) => f(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const span = (a: string, b: string) => (a === b ? short(a) : `${short(a)} → ${short(b)}`)
const days = (a: string, b: string) => `${diff(a, b) + 1}d`

const ZOOMS = [
  { days: 14, label: '2 weeks' },
  { days: 42, label: '6 weeks' },
  { days: 91, label: '3 months' },
] as const

const BAR: Record<string, { bar: string; label: string; dot: string }> = {
  completed: { bar: 'bg-success/20 border-success/50 text-success', label: 'Done', dot: 'bg-success' },
  running: { bar: 'bg-info/15 border-info/50 text-info', label: 'In progress', dot: 'bg-info' },
  planned: { bar: 'bg-muted border-border text-foreground/70', label: 'To do', dot: 'bg-muted-foreground/50' },
}

const ROW = 'h-10'
const LANE = 'h-7'
const AXIS = 'h-[52px]'

/** First Monday on or before `d`. */
const monday = (d: string) => add(d, -((weekday(d) + 6) % 7))
const anchor = (today: string, zoom: number) => monday(add(today, -Math.round(zoom * 0.25)))

/**
 * Home timeline: a compact, date-first Gantt strip around today.
 * - Axis with months, days (weekends shaded) and the current cycle band.
 * - Today line, plus a hover crosshair that shows the date under the pointer.
 * - Bars show their dates; overdue work is flagged in red.
 * - Editors drag a bar to move it, or its right edge to change the end date.
 * - ‹ Today › pages through time; the range menu sets the zoom.
 */
export function HomeTimeline({ items, cycles, today, editable }: { items: StripItem[]; cycles: StripCycle[]; today: string; editable: boolean }) {
  const router = useRouter()
  const [zoom, setZoom] = useState<number>(42)
  const [start, setStart] = useState(() => anchor(today, 42))
  const [hover, setHover] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'resize'; x: number; pd: number; days: number } | null>(null)
  const [overrides, setOverrides] = useState<Record<string, { start: string; end: string }>>({})
  const live = useRef<{ id: string; mode: 'move' | 'resize'; days: number } | null>(null)
  const moved = useRef(false)
  const grid = useRef<HTMLDivElement>(null)

  const end = add(start, zoom - 1)
  const pct = (d: string) => (diff(start, d) / zoom) * 100
  const clamp = (v: number) => Math.max(0, Math.min(100, v))
  const dayList = useMemo(() => Array.from({ length: zoom }, (_, i) => add(start, i)), [start, zoom])

  const effective = useMemo(() => items.map((i) => (overrides[i.id] ? { ...i, ...overrides[i.id] } : i)), [items, overrides])
  const visible = effective.filter((i) => i.end >= start && i.start <= end)
  const decisions = visible.filter((i) => i.kind === 'decision')
  const bars = visible.filter((i) => i.kind !== 'decision')
  const laneMap = new Map<string, StripItem[]>()
  for (const b of bars) laneMap.set(b.lane, [...(laneMap.get(b.lane) ?? []), b])
  const lanes = [...laneMap.entries()].map(([name, list]) => ({ name, list: [...list].sort((a, b) => a.start.localeCompare(b.start)) }))
  const shownCycles = cycles.filter((c) => c.end >= start && c.start <= end)

  const months = useMemo(() => {
    const out: { key: string; label: string; from: number; to: number }[] = []
    dayList.forEach((d, i) => {
      const key = d.slice(0, 7)
      const last = out.at(-1)
      if (last?.key === key) last.to = i + 1
      else out.push({ key, label: f(d, { month: 'long', year: 'numeric' }), from: i, to: i + 1 })
    })
    return out
  }, [dayList])

  const step = Math.max(7, Math.round(zoom / 3))
  const changeZoom = (z: number) => {
    setZoom(z)
    setStart(anchor(today, z))
  }

  const dates = (i: StripItem) => {
    if (drag?.id !== i.id) return { s: i.start, e: i.end }
    return drag.mode === 'move' ? { s: add(i.start, drag.days), e: add(i.end, drag.days) } : { s: i.start, e: add(i.end, Math.max(-diff(i.start, i.end), drag.days)) }
  }

  const onHover = (e: React.PointerEvent) => {
    const r = grid.current?.getBoundingClientRect()
    if (!r) return
    const idx = Math.floor(((e.clientX - r.left) / r.width) * zoom)
    setHover(idx >= 0 && idx < zoom ? idx : null)
    if (!drag) return
    const d = Math.round((e.clientX - drag.x) / drag.pd)
    if (d !== drag.days) {
      moved.current = true
      live.current = { id: drag.id, mode: drag.mode, days: d }
      setDrag({ ...drag, days: d })
    }
  }

  const begin = (i: StripItem, mode: 'move' | 'resize', e: React.PointerEvent) => {
    if (!editable || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    moved.current = false
    grid.current?.setPointerCapture(e.pointerId)
    live.current = { id: i.id, mode, days: 0 }
    setDrag({ id: i.id, mode, x: e.clientX, pd: (grid.current?.clientWidth ?? 800) / zoom, days: 0 })
  }

  const finish = async () => {
    const d = live.current
    live.current = null
    setDrag(null)
    if (!d || !d.days) return
    const i = effective.find((x) => x.id === d.id)
    if (!i) return
    const s = d.mode === 'move' ? add(i.start, d.days) : i.start
    const e = d.mode === 'move' ? add(i.end, d.days) : add(i.end, Math.max(-diff(i.start, i.end), d.days))
    const before = overrides[i.id]
    setOverrides((o) => ({ ...o, [i.id]: { start: s, end: e } }))
    const r = i.kind === 'task' ? await scheduleTaskAction(i.id, s, e) : await scheduleExperimentAction(i.id, s, e)
    if (r.error) {
      toast.error(r.error)
      setOverrides((o) => {
        const n = { ...o }
        if (before) n[i.id] = before
        else delete n[i.id]
        return n
      })
      return
    }
    toast.success(`${i.title}: ${span(s, e)} (${days(s, e)})`)
    router.refresh()
  }

  const dragged = drag ? effective.find((x) => x.id === drag.id) : null
  const chip = dragged ? (() => { const { s, e } = dates(dragged); return { left: clamp(pct(s)), text: `${span(s, e)} · ${days(s, e)}` } })() : hover !== null ? { left: ((hover + 0.5) / zoom) * 100, text: full(dayList[hover]!) } : null
  const todayIn = today >= start && today <= end
  const todayLeft = ((diff(start, today) + 0.5) / zoom) * 100
  const tick = (i: number, d: string) => (zoom <= 14 ? true : zoom <= 42 ? true : weekday(d) === 1 || i === 0)

  return (
    <div className="flex flex-col gap-3">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button size="icon-sm" variant="outline" aria-label="Earlier" onClick={() => setStart(add(start, -step))}>
            <ChevronLeft />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setStart(anchor(today, zoom))}>
            Today
          </Button>
          <Button size="icon-sm" variant="outline" aria-label="Later" onClick={() => setStart(add(start, step))}>
            <ChevronRight />
          </Button>
          <span className="ml-2 flex items-center gap-1.5 text-sm font-medium tabular-nums">
            <CalendarDays className="size-4 text-muted-foreground" />
            {f(start, { day: 'numeric', month: 'short', year: start.slice(0, 4) === end.slice(0, 4) ? undefined : 'numeric' })} – {f(end, { day: 'numeric', month: 'short', year: 'numeric' })}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="hidden items-center gap-3 lg:flex">
            {Object.values(BAR).map((v) => (
              <span key={v.label} className="inline-flex items-center gap-1.5">
                <span className={cn('h-2 w-3.5 rounded-sm', v.dot)} /> {v.label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-3.5 rounded-sm border border-destructive bg-destructive/10" /> Overdue
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rotate-45 rounded-[2px] bg-primary" /> Decision
            </span>
          </span>
          <select value={zoom} onChange={(e) => changeZoom(Number(e.target.value))} aria-label="Range" className="h-8 cursor-pointer rounded-md border bg-card px-2 text-xs text-foreground shadow-xs">
            {ZOOMS.map((z) => (
              <option key={z.days} value={z.days}>
                {z.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="max-h-[520px] overflow-y-auto rounded-xl border bg-card">
        <div className="flex">
          {/* Labels */}
          <div className="w-44 shrink-0 border-r sm:w-60">
            <div className={cn('sticky top-0 z-20 flex flex-col justify-end border-b bg-card px-3 pb-1.5', AXIS)}>
              <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Today</span>
              <span className="text-xs font-semibold tabular-nums">{full(today)}</span>
            </div>
            {shownCycles.length ? <div className={cn('flex items-center border-b px-3 text-[11px] font-medium text-muted-foreground', LANE)}>Cycles</div> : null}
            {decisions.length ? <div className={cn('flex items-center border-b px-3 text-[11px] font-medium text-muted-foreground', LANE)}>Decisions · {decisions.length}</div> : null}
            {lanes.map((l) => (
              <div key={l.name}>
                <div className={cn('flex items-center border-b bg-muted/30 px-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground', LANE)}>
                  <span className="truncate">{l.name}</span>
                </div>
                {l.list.map((i) => {
                  const { s, e } = dates(i)
                  const overdue = i.status !== 'completed' && e < today
                  return (
                    <Link key={`${i.kind}-${i.id}`} href={i.href} className={cn('group flex flex-col justify-center border-b px-3 transition hover:bg-accent/40', ROW, drag?.id === i.id && 'bg-primary/5')}>
                      <span className="flex items-center gap-1.5 text-[12.5px]">
                        <Icon item={i} />
                        <span className="min-w-0 flex-1 truncate group-hover:text-primary">{i.title}</span>
                      </span>
                      <span className={cn('pl-5 text-[10.5px] tabular-nums', overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                        {span(s, e)} · {days(s, e)}
                        {overdue ? ` · ${diff(e, today)}d overdue` : ''}
                      </span>
                    </Link>
                  )
                })}
              </div>
            ))}
          </div>

          {/* Grid */}
          <div ref={grid} className="relative min-w-0 flex-1 select-none" onPointerMove={onHover} onPointerLeave={() => !drag && setHover(null)} onPointerUp={finish} onPointerCancel={() => setDrag(null)}>
            {/* Axis */}
            <div className={cn('sticky top-0 z-20 border-b bg-card', AXIS)}>
              <div className="relative h-6 border-b border-border/60">
                {months.map((m) => (
                  <span key={m.key} className="absolute inset-y-0 flex items-center truncate border-l px-2 text-[11px] font-semibold first:border-l-0" style={{ left: `${(m.from / zoom) * 100}%`, width: `${((m.to - m.from) / zoom) * 100}%` }}>
                    {m.label}
                  </span>
                ))}
              </div>
              <div className="relative h-[27px]">
                {dayList.map((d, i) =>
                  tick(i, d) ? (
                    <span
                      key={d}
                      className={cn('absolute inset-y-0 flex flex-col items-center justify-center text-[10px] leading-tight tabular-nums', 'text-muted-foreground')}
                      style={{ left: `${(i / zoom) * 100}%`, width: `${((zoom > 42 ? 7 : 1) / zoom) * 100}%` }}
                    >
                      {zoom <= 14 ? <span className="text-[9px] uppercase">{f(d, { weekday: 'short' })}</span> : zoom > 42 ? <span className="text-[9px] uppercase">wk</span> : null}
                      <span className={cn('rounded px-0.5', d === today && 'bg-destructive px-1 font-bold text-destructive-foreground', weekday(d) === 1 && zoom <= 42 && d !== today && 'font-semibold text-foreground')}>{zoom > 42 ? short(d) : Number(d.slice(8))}</span>
                    </span>
                  ) : null,
                )}
              </div>
              {chip ? (
                <span className="pointer-events-none absolute top-[27px] z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-1.5 py-1 text-[10px] font-medium leading-none text-background shadow-md" style={{ left: `${Math.min(92, Math.max(8, chip.left))}%` }}>
                  {chip.text}
                </span>
              ) : null}
            </div>

            {/* Background: weekends, month lines, today, hover */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 top-[52px]">
              {zoom <= 42
                ? dayList.map((d, i) => (weekday(d) === 0 || weekday(d) === 6 ? <span key={d} className="absolute inset-y-0 bg-muted/45" style={{ left: `${(i / zoom) * 100}%`, width: `${(1 / zoom) * 100}%` }} /> : null))
                : null}
              {months.slice(1).map((m) => (
                <span key={m.key} className="absolute inset-y-0 border-l border-dashed border-border" style={{ left: `${(m.from / zoom) * 100}%` }} />
              ))}
              {hover !== null && !drag ? <span className="absolute inset-y-0 w-px bg-foreground/25" style={{ left: `${((hover + 0.5) / zoom) * 100}%` }} /> : null}
              {todayIn ? <span className="absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-destructive/80" style={{ left: `${todayLeft}%` }} /> : null}
            </div>

            {/* Cycles */}
            {shownCycles.length ? (
              <div className={cn('relative border-b', LANE)}>
                {shownCycles.map((c) => {
                  const l = clamp(pct(c.start))
                  const r = clamp(pct(add(c.end, 1)))
                  return (
                    <Tooltip key={c.id} content={`${c.name} · ${span(c.start, c.end)} · ${c.status}`}>
                      <Link href={`/cycles?id=${c.id}`} className={cn('absolute top-1 flex h-5 items-center truncate rounded px-2 text-[10.5px] font-medium', c.status === 'active' ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')} style={{ left: `${l}%`, width: `${r - l}%` }}>
                        {c.name} · {span(c.start, c.end)}
                      </Link>
                    </Tooltip>
                  )
                })}
              </div>
            ) : null}

            {/* Decisions */}
            {decisions.length ? (
              <div className={cn('relative border-b', LANE)}>
                {decisions.map((d) => (
                  <Tooltip key={d.id} content={<span className="flex flex-col gap-0.5"><span className="font-medium">{d.title}</span><span>Decision · {full(d.start)} · {d.status}</span></span>}>
                    <Link href={d.href} aria-label={d.title} className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border-2 border-primary bg-primary transition hover:scale-125" style={{ left: `${((diff(start, d.start) + 0.5) / zoom) * 100}%` }} />
                  </Tooltip>
                ))}
              </div>
            ) : null}

            {/* Bars */}
            {lanes.map((l) => (
              <div key={l.name}>
                <div className={cn('border-b bg-muted/30', LANE)} />
                {l.list.map((i) => {
                  const { s, e } = dates(i)
                  const L = clamp(pct(s))
                  const R = clamp(pct(add(e, 1)))
                  const st = BAR[i.status] ?? BAR.planned!
                  const overdue = i.status !== 'completed' && e < today
                  const can = editable && (i.kind === 'task' || i.kind === 'experiment' || i.kind === 'launch')
                  const dateText = span(s, e)
                  return (
                    <div key={`${i.kind}-${i.id}`} className={cn('relative border-b', ROW)}>
                      {R > L ? (
                        <>
                          <Tooltip
                            content={
                              <span className="flex flex-col gap-0.5">
                                <span className="font-medium">{i.title}</span>
                                <span>
                                  {full(s)} → {full(e)} ({days(s, e)})
                                </span>
                                <span>
                                  {st.label}
                                  {i.owner ? ` · ${i.owner}` : ''}
                                  {overdue ? ` · ${diff(e, today)} days overdue` : ''}
                                </span>
                                {can ? <span className="text-muted-foreground">Drag to move · drag the right edge to change the end date</span> : null}
                              </span>
                            }
                          >
                            <Link
                              href={i.href}
                              draggable={false}
                              onClick={(ev) => {
                                if (moved.current) {
                                  ev.preventDefault()
                                  moved.current = false
                                }
                              }}
                              onPointerDown={(ev) => can && begin(i, 'move', ev)}
                              className={cn(
                                'absolute top-2 flex h-6 items-center overflow-hidden border text-[11px] font-medium shadow-xs transition-shadow hover:shadow-md',
                                st.bar,
                                i.kind === 'task' ? 'rounded-full' : 'rounded-md',
                                overdue && 'border-destructive bg-destructive/10 text-destructive',
                                pct(s) < 0 && 'rounded-l-none border-l-0',
                                pct(add(e, 1)) > 100 && 'rounded-r-none border-r-0',
                                can && (drag?.id === i.id ? 'z-10 cursor-grabbing shadow-lg ring-2 ring-primary/40' : 'cursor-grab'),
                              )}
                              style={{ left: `${L}%`, width: `${R - L}%`, minWidth: 10 }}
                            >
                              <span className="truncate px-2">{i.title}</span>
                              {can ? <span onPointerDown={(ev) => begin(i, 'resize', ev)} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-foreground/15" aria-hidden /> : null}
                            </Link>
                          </Tooltip>
                          {R < 82 ? (
                            <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap pl-1.5 text-[10px] tabular-nums text-muted-foreground" style={{ left: `${R}%` }}>
                              {dateText}
                            </span>
                          ) : L > 18 ? (
                            <span className="pointer-events-none absolute top-1/2 -translate-x-full -translate-y-1/2 whitespace-nowrap pr-1.5 text-[10px] tabular-nums text-muted-foreground" style={{ left: `${L}%` }}>
                              {dateText}
                            </span>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            ))}

            {bars.length === 0 && decisions.length === 0 ? (
              <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
                Nothing scheduled {short(start)} – {short(end)}. Use ‹ › to look elsewhere.
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {editable ? <p className="text-[11px] text-muted-foreground">Hover anywhere to read the date. Drag a bar to reschedule it, or drag its right edge to change the end date. Changes save when you let go.</p> : null}
    </div>
  )
}

function Icon({ item }: { item: TimelineItem }) {
  if (item.status === 'completed') return <CheckCircle2 className="size-3.5 shrink-0 text-success" />
  if (item.kind === 'task') return <ListChecks className="size-3.5 shrink-0 text-muted-foreground" />
  if (item.kind === 'launch') return <Rocket className="size-3.5 shrink-0 text-info" />
  return <FlaskConical className="size-3.5 shrink-0 text-info" />
}
