'use client'

import { useActionState, useState } from 'react'
import { ArrowLeft, Bot, Check, CreditCard, FilePlus2, FlaskConical, GitBranch, KanbanSquare, LineChart, Loader2, Plus, Target } from 'lucide-react'
import { createWorkspaceAction } from '@/app/actions/auth'
import { SourceIcon } from '@/components/claims'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/misc'
import type { FormState } from '@/lib/actions'
import type { WorkspaceTemplate } from '@/lib/seed/templates'
import { cn } from '@/lib/utils'

const ICON: Record<string, { icon: React.ComponentType<{ className?: string }>; hue: string }> = {
  saas: { icon: LineChart, hue: 'from-orange-500 to-rose-500' },
  'pm-saas': { icon: KanbanSquare, hue: 'from-sky-500 to-cyan-500' },
  billing: { icon: CreditCard, hue: 'from-emerald-500 to-teal-500' },
  'ai-agent': { icon: Bot, hue: 'from-fuchsia-500 to-pink-500' },
}

/**
 * "Create workspace": step 1 picks a template (blank or one of the complete
 * example workspaces), step 2 names it. The new workspace is isolated and the
 * creator is its owner. Template data is flagged as sample data (removable).
 */
export function NewWorkspaceDialog({ open, onOpenChange, templates }: { open: boolean; onOpenChange: (v: boolean) => void; templates: WorkspaceTemplate[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createWorkspaceAction, {})
  const [start, setStart] = useState<string | null>(null)
  const [name, setName] = useState('')
  const tpl = templates.find((t) => t.key === start)
  const close = (v: boolean) => {
    if (pending) return
    onOpenChange(v)
    if (!v) {
      setStart(null)
      setName('')
    }
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-3xl">
        {start === null ? (
          <>
            <DialogHeader>
              <DialogTitle>Create a workspace</DialogTitle>
              <DialogDescription>Start blank, or from a complete example workspace with real decisions, assumptions, experiments, sources and AI drafts to learn from.</DialogDescription>
            </DialogHeader>
            <button
              type="button"
              onClick={() => setStart('')}
              className="group flex cursor-pointer items-center gap-3 rounded-xl border border-dashed bg-card p-3.5 text-left transition hover:border-primary/50 hover:bg-primary/[0.03]"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground group-hover:text-primary">
                <FilePlus2 className="size-5" />
              </span>
              <span>
                <span className="block text-sm font-medium">Blank workspace</span>
                <span className="block text-xs text-muted-foreground">Connect your own Slack, Drive and Jira, and log your first decision.</span>
              </span>
            </button>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Templates from example workspaces</p>
            <div className="grid max-h-[55vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
              {templates.map((t) => {
                const I = ICON[t.key] ?? ICON.saas!
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      setStart(t.key)
                      setName(t.name.replace(/^./, (c) => c.toUpperCase()))
                    }}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card text-left shadow-xs transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
                  >
                    <span className={cn('flex items-center gap-3 bg-gradient-to-br px-4 py-3 text-white', I.hue)}>
                      <span className="grid size-9 place-items-center rounded-lg bg-white/20">
                        <I.icon className="size-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{t.name.replace(/^./, (c) => c.toUpperCase())}</span>
                        <span className="flex items-center gap-1 text-[11px] text-white/85">
                          {t.sourceKinds.map((k) => (
                            <span key={k} className="grid size-4 place-items-center rounded bg-white/90">
                              <SourceIcon kind={k} />
                            </span>
                          ))}
                          <span className="ml-1">{t.counts.sources} sources</span>
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-1 flex-col gap-2.5 p-4">
                      <span className="text-xs leading-relaxed text-muted-foreground">{t.tagline}</span>
                      <span className="flex flex-wrap gap-1">
                        {t.areas.map((a) => (
                          <span key={a} className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] text-muted-foreground">
                            {a}
                          </span>
                        ))}
                      </span>
                      <span className="mt-auto grid grid-cols-3 gap-2 border-t pt-2.5 text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <GitBranch className="size-3.5" /> {t.counts.decisions} decisions
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Target className="size-3.5" /> {t.counts.assumptions} assumptions
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <FlaskConical className="size-3.5" /> {t.counts.experiments} experiments
                        </span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <button type="button" onClick={() => setStart(null)} disabled={pending} className="grid size-7 cursor-pointer place-items-center rounded-md hover:bg-accent" aria-label="Back to templates">
                  <ArrowLeft className="size-4" />
                </button>
                {tpl ? `New workspace from “${tpl.name}”` : 'New blank workspace'}
              </DialogTitle>
              <DialogDescription>{tpl ? 'Everything in the template is copied into your new workspace as sample data. Edit it freely, or remove it in one click when your own data is in.' : 'An empty, isolated workspace. You will be its owner.'}</DialogDescription>
            </DialogHeader>
            <form action={action} className="flex flex-col gap-5">
              <input type="hidden" name="sample" value={start} />
              <Field label="Workspace name">
                <Input name="workspaceName" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mobile App Team" required minLength={2} maxLength={120} autoFocus className="h-10" />
              </Field>
              {tpl ? (
                <div className="rounded-xl border bg-muted/30 p-4 text-sm">
                  <p className="mb-2 font-medium">What you get</p>
                  <ul className="grid gap-1.5 text-[13px] text-muted-foreground sm:grid-cols-2">
                    {[
                      `${tpl.areas.length} product areas: ${tpl.areas.join(', ')}`,
                      `${tpl.counts.decisions} decisions with options, rationale and evidence`,
                      `${tpl.counts.assumptions} assumptions with invalidation signals`,
                      `${tpl.counts.experiments} experiments with predicted vs actual metrics`,
                      `${tpl.counts.sources} Slack, Drive, Jira and uploaded sources`,
                      'AI retro and brief drafts, waiting for your review',
                    ].map((x) => (
                      <li key={x} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-success" /> {x}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-muted-foreground">
                    Try asking: <span className="font-medium text-foreground">“{tpl.sampleQuestion}”</span>
                  </p>
                </div>
              ) : null}
              {state.error ? <Alert variant="destructive">{state.error}</Alert> : null}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => close(false)} disabled={pending}>
                  Cancel
                </Button>
                <Button type="submit" variant="brand" disabled={pending}>
                  {pending ? <Loader2 className="animate-spin" /> : <Plus />}
                  {pending ? (tpl ? 'Copying template…' : 'Creating…') : 'Create workspace'}
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
