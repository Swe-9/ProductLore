'use client'

import { useActionState, useState, useTransition } from 'react'
import { CheckCircle2, Loader2, Play, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { assignToCycleAction, completeCycleAction, saveCycleAction, startCycleAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import type { FormState } from '@/lib/actions'

function iso(d: Date) {
  return d.toISOString().slice(0, 10)
}

export function CycleForm({ label = 'New cycle' }: { label?: string }) {
  const [open, setOpen] = useState(false)
  const [range, setRange] = useState<{ start: string; end: string } | null>(null)
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev: FormState, fd: FormData) => {
    const r = await saveCycleAction(prev, fd)
    if (r.ok) {
      toast.success(r.message ?? 'Saved')
      setOpen(false)
    }
    return r
  }, {})
  const openForm = () => {
    const now = Date.now()
    setRange({ start: iso(new Date(now)), end: iso(new Date(now + 13 * 86_400_000)) })
    setOpen(true)
  }
  return (
    <>
      <Button variant="brand" onClick={openForm}>
        <Plus /> {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New cycle</DialogTitle>
            <DialogDescription>A time-box for a set of tasks. Two weeks is typical.</DialogDescription>
          </DialogHeader>
          <form action={action} className="flex flex-col gap-4">
            <Field label="Name">
              <Input name="name" required maxLength={80} placeholder="Cycle 12" autoFocus />
            </Field>
            <Field label="Goal (optional)">
              <Input name="goal" maxLength={500} placeholder="Ship the fixed-price pilot" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start">
                <Input name="startDate" type="date" required defaultValue={range?.start} />
              </Field>
              <Field label="End">
                <Input name="endDate" type="date" required defaultValue={range?.end} />
              </Field>
            </div>
            <Field label="Capacity (points)" hint="How much the team can take on. Leave empty if you don't estimate.">
              <Input name="capacity" type="number" min={0} max={1000} placeholder="20" />
            </Field>
            {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="brand" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : null} Create cycle
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function CycleControls({ id, status, others, openTasks }: { id: string; status: string; others: { id: string; name: string }[]; openTasks: number }) {
  const [open, setOpen] = useState(false)
  if (status === 'completed') return null
  return (
    <div className="flex gap-2">
      {status === 'planned' ? (
        <form action={startCycleAction}>
          <input type="hidden" name="id" value={id} />
          <Button type="submit" variant="outline">
            <Play /> Start cycle
          </Button>
        </form>
      ) : null}
      <Button variant="outline" onClick={() => setOpen(true)}>
        <CheckCircle2 /> Complete cycle
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Complete this cycle</DialogTitle>
            <DialogDescription>{openTasks ? `${openTasks} unfinished task${openTasks === 1 ? '' : 's'} will move:` : 'All tasks are done.'}</DialogDescription>
          </DialogHeader>
          <form action={completeCycleAction} onSubmit={() => setTimeout(() => setOpen(false), 50)} className="flex flex-col gap-4">
            <input type="hidden" name="id" value={id} />
            {openTasks ? (
              <Field label="Move unfinished tasks to">
                <Select name="rollTo" defaultValue={others[0]?.id ?? ''}>
                  <option value="">Backlog (no cycle)</option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="brand">
                Complete cycle
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Pick backlog tasks to plan into the cycle. */
export function PlanTasks({ cycleId, backlog }: { cycleId: string; backlog: { id: string; key: number; title: string; estimate: number | null }[] }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [pending, start] = useTransition()
  const pts = backlog.filter((t) => picked.has(t.id)).reduce((s, t) => s + (t.estimate ?? 1), 0)
  const submit = () =>
    start(async () => {
      const r = await assignToCycleAction([...picked], cycleId)
      if (r.error) toast.error(r.error)
      else {
        toast.success(`Planned ${picked.size} task${picked.size === 1 ? '' : 's'}`)
        setPicked(new Set())
        setOpen(false)
      }
    })
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} disabled={!backlog.length}>
        <Plus /> Add from backlog
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Plan tasks into this cycle</DialogTitle>
            <DialogDescription>Open tasks that aren&apos;t in a cycle yet.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-lg border">
            {backlog.map((t) => (
              <li key={t.id}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={picked.has(t.id)}
                    onChange={(e) =>
                      setPicked((s) => {
                        const n = new Set(s)
                        if (e.target.checked) n.add(t.id)
                        else n.delete(t.id)
                        return n
                      })
                    }
                  />
                  <span className="w-12 font-mono text-xs text-muted-foreground">#{t.key}</span>
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{t.estimate ?? 1} pt</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {picked.size} selected · {pts} pts
            </span>
            <Button variant="brand" onClick={submit} disabled={!picked.size || pending}>
              {pending ? <Loader2 className="animate-spin" /> : null} Plan into cycle
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
