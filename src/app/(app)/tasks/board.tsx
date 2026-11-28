'use client'

import Link from 'next/link'
import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Calendar, ChevronsUp, ExternalLink, GitBranch, Link2, List, Loader2, MessageSquare, Minus, Plus, RefreshCw, Rows3, Target, Trash2, X } from 'lucide-react'
import { Comments } from '@/components/comments'
import { toast } from 'sonner'
import { deleteTaskAction, moveTaskAction, saveTaskAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { Avatar, Tooltip } from '@/components/ui/overlay'
import type { FormState } from '@/lib/actions'
import type { TaskRow, TaskStatus } from '@/lib/services/tasks'
import { cn } from '@/lib/utils'

const COLUMNS: { id: TaskStatus; label: string; dot: string }[] = [
  { id: 'backlog', label: 'Backlog', dot: 'bg-muted-foreground/40' },
  { id: 'todo', label: 'To do', dot: 'bg-muted-foreground' },
  { id: 'in_progress', label: 'In progress', dot: 'bg-info' },
  { id: 'in_review', label: 'In review', dot: 'bg-warning' },
  { id: 'done', label: 'Done', dot: 'bg-success' },
]
const PRIORITY = {
  urgent: { icon: AlertTriangle, cls: 'text-destructive', label: 'Urgent' },
  high: { icon: ChevronsUp, cls: 'text-warning-foreground', label: 'High' },
  medium: { icon: Minus, cls: 'text-info', label: 'Medium' },
  low: { icon: ArrowDown, cls: 'text-muted-foreground', label: 'Low' },
} as const

interface Opt {
  id: string
  name: string
}

export interface BoardProps {
  tasks: TaskRow[]
  cycles: Opt[]
  me: string
  members: Opt[]
  areas: Opt[]
  decisions: Opt[]
  assumptions: Opt[]
  experiments: Opt[]
  canEdit: boolean
  prefix: string
  today: string
  initialOpen?: string | null
  newFrom?: { decisionId?: string; assumptionId?: string; title?: string } | null
}

export function TaskBoard(p: BoardProps) {
  const [tasks, setTasks] = useState(p.tasks)
  const [view, setView] = useState<'board' | 'list'>('board')
  const [editing, setEditing] = useState<TaskRow | 'new' | null>(p.newFrom ? 'new' : p.initialOpen ? (p.tasks.find((t) => t.id === p.initialOpen) ?? null) : null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<TaskStatus | null>(null)
  const [, start] = useTransition()
  const [showDone, setShowDone] = useState(true)
  // Keep local (optimistic) state in sync when the server sends a fresh list.
  const [prevServer, setPrevServer] = useState(p.tasks)
  if (prevServer !== p.tasks) {
    setPrevServer(p.tasks)
    setTasks(p.tasks)
  }

  const byCol = useMemo(() => {
    const m = new Map<TaskStatus, TaskRow[]>()
    for (const c of COLUMNS) m.set(c.id, [])
    for (const t of tasks) if (m.has(t.status)) m.get(t.status)!.push(t)
    for (const l of m.values()) l.sort((a, b) => a.position - b.position)
    return m
  }, [tasks])

  const drop = (status: TaskStatus, beforeId: string | null) => {
    const id = drag
    setDrag(null)
    setOver(null)
    if (!id || !p.canEdit) return
    const col = (byCol.get(status) ?? []).filter((t) => t.id !== id)
    const idx = beforeId ? col.findIndex((t) => t.id === beforeId) : col.length
    const prev = col[idx - 1]?.position ?? (col[0] ? col[0].position - 1 : 0)
    const next = col[idx]?.position ?? prev + 2
    const position = (prev + next) / 2
    const before = tasks
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, status, position } : t)))
    start(async () => {
      const r = await moveTaskAction(id, status, position)
      if (r.error) {
        setTasks(before)
        toast.error(r.error)
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border bg-card p-0.5 shadow-xs">
          {(
            [
              ['board', 'Board', Rows3],
              ['list', 'List', List],
            ] as const
          ).map(([v, l, I]) => (
            <button key={v} type="button" onClick={() => setView(v)} className={cn('inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] transition', view === v ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
              <I className="size-3.5" /> {l}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="accent-primary" /> Show done
          </label>
          {p.canEdit ? (
            <Button size="sm" variant="brand" onClick={() => setEditing('new')}>
              <Plus /> New task
            </Button>
          ) : null}
        </div>
      </div>

      {view === 'board' ? (
        <div className="grid auto-cols-[minmax(260px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
          {COLUMNS.filter((c) => showDone || c.id !== 'done').map((col) => {
            const items = byCol.get(col.id) ?? []
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  if (!p.canEdit) return
                  e.preventDefault()
                  setOver(col.id)
                }}
                onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
                onDrop={(e) => {
                  e.preventDefault()
                  drop(col.id, null)
                }}
                className={cn('flex min-h-[420px] flex-col gap-2 rounded-xl border bg-muted/30 p-2 transition', over === col.id && 'border-primary/50 bg-primary/[0.04]')}
              >
                <div className="flex items-center justify-between px-1.5 py-1">
                  <span className="flex items-center gap-2 text-[13px] font-semibold">
                    <span className={cn('size-2 rounded-full', col.dot)} /> {col.label}
                    <span className="rounded bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{items.length}</span>
                  </span>
                  {p.canEdit ? (
                    <button type="button" aria-label={`Add to ${col.label}`} onClick={() => setEditing({ ...emptyTask(), status: col.id })} className="grid size-6 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
                      <Plus className="size-3.5" />
                    </button>
                  ) : null}
                </div>
                {items.map((t) => (
                  <Card
                    key={t.id}
                    t={t}
                    prefix={p.prefix}
                    today={p.today}
                    draggable={p.canEdit}
                    dragging={drag === t.id}
                    onDragStart={() => setDrag(t.id)}
                    onDropBefore={() => drop(col.id, t.id)}
                    onOpen={() => setEditing(t)}
                  />
                ))}
                {items.length === 0 ? <p className="px-2 py-6 text-center text-xs text-muted-foreground">{p.canEdit ? 'Drop tasks here' : 'Empty'}</p> : null}
              </div>
            )
          })}
        </div>
      ) : (
        <ListView tasks={tasks.filter((t) => showDone || t.status !== 'done')} prefix={p.prefix} today={p.today} onOpen={setEditing} />
      )}

      {editing ? <TaskPanel {...p} task={editing === 'new' ? { ...emptyTask(), decision_id: p.newFrom?.decisionId ?? null, assumption_id: p.newFrom?.assumptionId ?? null, title: p.newFrom?.title ?? '' } : editing} allTasks={tasks} onClose={() => setEditing(null)} /> : null}
    </div>
  )
}

function emptyTask(): TaskRow {
  return {
    id: '', key: 0, title: '', description: '', status: 'todo', priority: 'medium', assignee_id: null, assignee_name: null, due_date: null, estimate: null, area_id: null, area_name: null,
    decision_id: null, decision_title: null, assumption_id: null, assumption_statement: null, assumption_status: null, experiment_id: null, experiment_title: null, meeting_id: null,
    cycle_id: null, cycle_name: null, start_date: null, external_source: null, external_key: null, external_url: null, comment_count: 0,
    labels: [], position: 0, blocked_by: 0, blocked_by_ids: [], created_at: '', completed_at: null,
  }
}

function Card({ t, prefix, today, draggable, dragging, onDragStart, onDropBefore, onOpen }: { t: TaskRow; prefix: string; today: string; draggable: boolean; dragging: boolean; onDragStart: () => void; onDropBefore: () => void; onOpen: () => void }) {
  const P = PRIORITY[t.priority]
  const overdue = t.due_date && t.due_date < today && t.status !== 'done'
  return (
    <div
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onDropBefore()
      }}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      role="button"
      tabIndex={0}
      className={cn('group cursor-pointer rounded-lg border bg-card p-3 text-left shadow-xs transition hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40', dragging && 'opacity-40', t.status === 'done' && 'bg-muted/40')}
    >
      <div className="flex items-start gap-2">
        <Tooltip content={`${P.label} priority`}>
          <P.icon className={cn('mt-0.5 size-3.5 shrink-0', P.cls)} />
        </Tooltip>
        <p className={cn('min-w-0 flex-1 text-[13px] font-medium leading-snug', t.status === 'done' && 'text-muted-foreground line-through decoration-muted-foreground/60')}>{t.title}</p>
      </div>
      {t.decision_title || t.assumption_statement ? (
        <div className="mt-2 flex flex-col gap-1">
          {t.decision_title ? (
            <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
              <GitBranch className="size-3 shrink-0 text-primary" /> <span className="truncate">{t.decision_title}</span>
            </span>
          ) : null}
          {t.assumption_statement ? (
            <span className={cn('inline-flex min-w-0 items-center gap-1 text-[11px]', t.assumption_status === 'at_risk' || t.assumption_status === 'invalidated' ? 'text-warning-foreground' : 'text-muted-foreground')}>
              <Target className="size-3 shrink-0" /> <span className="truncate">{t.assumption_statement}</span>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="mt-2.5 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span className="font-mono">
          {prefix}-{t.key}
        </span>
        {t.external_key ? (
          <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1" title={`Synced with ${t.external_source === 'linear' ? 'Linear' : 'Jira'}`}>
            <RefreshCw className="size-2.5" /> {t.external_key}
          </span>
        ) : null}
        {t.comment_count ? (
          <span className="inline-flex items-center gap-0.5">
            <MessageSquare className="size-3" /> {t.comment_count}
          </span>
        ) : null}
        {t.blocked_by ? (
          <span className="inline-flex items-center gap-0.5 rounded bg-destructive/10 px-1 text-destructive">
            <Link2 className="size-3" /> blocked
          </span>
        ) : null}
        {t.labels.slice(0, 2).map((l) => (
          <span key={l} className="rounded bg-muted px-1.5 text-foreground">
            {l}
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1.5">
          {t.due_date ? (
            <span className={cn('inline-flex items-center gap-0.5', overdue && 'font-medium text-destructive')}>
              <Calendar className="size-3" /> {new Date(`${t.due_date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}
            </span>
          ) : null}
          {t.assignee_name ? <Avatar name={t.assignee_name} userId={t.assignee_id} size="xs" className="ring-0" /> : null}
        </span>
      </div>
    </div>
  )
}

function ListView({ tasks, prefix, today, onOpen }: { tasks: TaskRow[]; prefix: string; today: string; onOpen: (t: TaskRow) => void }) {
  const [sort, setSort] = useState<'priority' | 'due' | 'key'>('priority')
  const rank = { urgent: 0, high: 1, medium: 2, low: 3 }
  const sorted = [...tasks].sort((a, b) => (sort === 'priority' ? rank[a.priority] - rank[b.priority] : sort === 'due' ? (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') : a.key - b.key))
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="w-20 px-3 py-2 font-medium">
              <button type="button" onClick={() => setSort('key')} className="inline-flex cursor-pointer items-center gap-1">
                ID {sort === 'key' ? <ArrowUp className="size-3" /> : null}
              </button>
            </th>
            <th className="px-3 py-2 font-medium">Task</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">
              <button type="button" onClick={() => setSort('priority')} className="inline-flex cursor-pointer items-center gap-1">
                Priority {sort === 'priority' ? <ArrowUp className="size-3" /> : null}
              </button>
            </th>
            <th className="hidden px-3 py-2 font-medium lg:table-cell">Why (decision)</th>
            <th className="px-3 py-2 font-medium">Assignee</th>
            <th className="px-3 py-2 font-medium">
              <button type="button" onClick={() => setSort('due')} className="inline-flex cursor-pointer items-center gap-1">
                Due {sort === 'due' ? <ArrowUp className="size-3" /> : null}
              </button>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {sorted.map((t) => {
            const P = PRIORITY[t.priority]
            const col = COLUMNS.find((c) => c.id === t.status)
            return (
              <tr key={t.id} onClick={() => onOpen(t)} className="cursor-pointer transition hover:bg-accent/40">
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {prefix}-{t.key}
                </td>
                <td className="px-3 py-2 font-medium">{t.title}</td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span className={cn('size-2 rounded-full', col?.dot ?? 'bg-muted')} /> {col?.label ?? t.status}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <span className={cn('inline-flex items-center gap-1 text-xs', P.cls)}>
                    <P.icon className="size-3.5" /> {P.label}
                  </span>
                </td>
                <td className="hidden max-w-xs truncate px-3 py-2 text-xs text-muted-foreground lg:table-cell">{t.decision_title ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{t.assignee_name ?? <span className="text-muted-foreground">Unassigned</span>}</td>
                <td className={cn('px-3 py-2 text-xs', t.due_date && t.due_date < today && t.status !== 'done' ? 'font-medium text-destructive' : 'text-muted-foreground')}>{t.due_date ?? '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {sorted.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No tasks.</p> : null}
    </div>
  )
}

function TaskPanel(p: BoardProps & { task: TaskRow; allTasks: TaskRow[]; onClose: () => void }) {
  const t = p.task
  const [state, action, pending] = useActionState<FormState, FormData>(saveTaskAction, {})
  const last = useRef(state)
  useEffect(() => {
    if (state === last.current) return
    last.current = state
    if (state.ok) {
      toast.success(state.message ?? 'Saved')
      p.onClose()
    }
  }, [state, p])
  const ro = !p.canEdit
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]" onClick={p.onClose}>
      <aside className="flex h-full w-full max-w-xl flex-col overflow-y-auto border-l bg-background shadow-2xl animate-fade-in" onClick={(e) => e.stopPropagation()} aria-label="Task">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-background/90 px-5 py-3 backdrop-blur">
          <span className="font-mono text-xs text-muted-foreground">{t.id ? `${p.prefix}-${t.key}` : 'New task'}</span>
          <div className="flex items-center gap-1">
            {t.id && p.canEdit ? (
              <form action={deleteTaskAction} onSubmit={() => setTimeout(p.onClose, 50)}>
                <input type="hidden" name="id" value={t.id} />
                <Button size="icon-sm" variant="ghost" type="submit" aria-label="Delete task" className="text-muted-foreground hover:text-destructive">
                  <Trash2 />
                </Button>
              </form>
            ) : null}
            <Button size="icon-sm" variant="ghost" onClick={p.onClose} aria-label="Close">
              <X />
            </Button>
          </div>
        </div>
        <form action={action} className="flex flex-col gap-4 p-5">
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="blockedByTouched" value="1" />
          {t.external_url ? (
            <a href={t.external_url} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs text-muted-foreground hover:text-foreground">
              <RefreshCw className="size-3" /> Two-way synced with {t.external_source === 'linear' ? 'Linear' : 'Jira'} · {t.external_key} <ExternalLink className="size-3" />
            </a>
          ) : null}
          <input name="title" defaultValue={t.title} placeholder="Task title" required minLength={2} maxLength={200} disabled={ro} autoFocus={!t.id} className="w-full bg-transparent text-xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground" />
          <Textarea name="description" defaultValue={t.description} rows={4} placeholder="Details, acceptance criteria, links…" disabled={ro} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <Select name="status" defaultValue={t.status} disabled={ro}>
                {[...COLUMNS, { id: 'cancelled', label: 'Cancelled' }].map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select name="priority" defaultValue={t.priority} disabled={ro}>
                {Object.entries(PRIORITY).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Assignee">
              <Select name="assigneeId" defaultValue={t.assignee_id ?? ''} disabled={ro}>
                <option value="">Unassigned</option>
                {p.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Cycle">
              <Select name="cycleId" defaultValue={t.cycle_id ?? ''} disabled={ro}>
                <option value="">No cycle (backlog)</option>
                {p.cycles.map((cy) => (
                  <option key={cy.id} value={cy.id}>
                    {cy.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Start date">
              <Input name="startDate" type="date" defaultValue={t.start_date ?? ''} disabled={ro} />
            </Field>
            <Field label="Due date">
              <Input name="dueDate" type="date" defaultValue={t.due_date ?? ''} disabled={ro} />
            </Field>
            <Field label="Estimate (points)">
              <Input name="estimate" type="number" min={0} max={100} defaultValue={t.estimate ?? ''} disabled={ro} />
            </Field>
            <Field label="Product area">
              <Select name="areaId" defaultValue={t.area_id ?? ''} disabled={ro}>
                <option value="">None</option>
                {p.areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="rounded-xl border bg-muted/20 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Why this task exists</p>
            <div className="grid gap-3">
              <Field label="Implements decision">
                <Select name="decisionId" defaultValue={t.decision_id ?? ''} disabled={ro}>
                  <option value="">None</option>
                  {p.decisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Depends on assumption" hint="You'll see a warning on the card if the watcher puts it at risk.">
                <Select name="assumptionId" defaultValue={t.assumption_id ?? ''} disabled={ro}>
                  <option value="">None</option>
                  {p.assumptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Part of experiment">
                <Select name="experimentId" defaultValue={t.experiment_id ?? ''} disabled={ro}>
                  <option value="">None</option>
                  {p.experiments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {t.decision_id ? (
                <Link href={`/decisions/${t.decision_id}`} className="text-xs text-primary hover:underline">
                  Open decision →
                </Link>
              ) : null}
            </div>
          </div>
          <Field label="Blocked by" hint="Hold Cmd/Ctrl to pick several.">
            <select name="blockedBy" multiple disabled={ro} defaultValue={t.blocked_by_ids ?? []} className="min-h-24 rounded-lg border bg-card p-1 text-sm">
              {p.allTasks
                .filter((x) => x.id !== t.id && ((x.status !== 'done' && x.status !== 'cancelled') || t.blocked_by_ids?.includes(x.id)))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {p.prefix}-{x.key} {x.title}{x.status === 'done' ? ' (done)' : ''}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Labels" hint="Comma separated">
            <Input name="labels" defaultValue={t.labels.join(', ')} placeholder="frontend, q1" disabled={ro} />
          </Field>
          {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
          {p.canEdit ? (
            <div className="sticky bottom-0 -mx-5 flex justify-end gap-2 border-t bg-background px-5 py-3">
              <Button type="button" variant="ghost" onClick={p.onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="brand" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : null} {t.id ? 'Save task' : 'Create task'}
              </Button>
            </div>
          ) : null}
        </form>
        {t.id ? (
          <section className="border-t px-5 py-4">
            <p className="mb-3 text-sm font-semibold">Comments</p>
            <Comments target="task" targetId={t.id} members={p.members} me={p.me} />
          </section>
        ) : null}
      </aside>
    </div>
  )
}
