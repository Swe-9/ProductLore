'use client'

import { useActionState, useState } from 'react'
import { CheckCircle2, ExternalLink, KeyRound, Loader2, Sparkles, Trash2 } from 'lucide-react'
import { removePersonalAiKeyAction, savePersonalAiKeyAction } from '@/app/actions/assist'
import { FormMessage } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import type { FormState } from '@/lib/actions'
import { cn, formatRelative } from '@/lib/utils'

/**
 * Personal Gemini key (Settings, Your account). Anyone can add one; it powers
 * the AI work they start, on their own quota, in every workspace.
 */
export function PersonalKeyCard({ current, defaultModel, blocked }: { current: { model: string; hint: string; verifiedAt: string | null; lastUsedAt: string | null; lastError: string | null } | null; defaultModel: string; blocked?: string }) {
  const [editing, setEditing] = useState(!current)
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev: FormState, fd: FormData) => {
    const r = await savePersonalAiKeyAction(prev, fd)
    if (r.ok) setEditing(false)
    return r
  }, {})
  const [removed, remove, removing] = useActionState<FormState, FormData>(async () => {
    const r = await removePersonalAiKeyAction()
    if (r.ok) setEditing(true)
    return r
  }, {})
  const failing = current?.lastError && /429|quota|rate|RESOURCE_EXHAUSTED/i.test(current.lastError)

  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Sparkles className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">Your personal Gemini key</p>
          <p className="text-xs text-muted-foreground">
            Used for the AI you start (Ask, drafts you request, meeting extraction, decision suggestions) in every workspace, on your own quota. Without it, AI uses the workspace key or the shared server key, which can hit the free-tier limit when many people use it.
          </p>
        </div>
      </div>

      {current && !editing ? (
        <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5', failing ? 'border-warning/50 bg-warning/5' : 'border-success/40 bg-success/5')}>
          <div className="min-w-0 text-sm">
            <p className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className={cn('size-4', failing ? 'text-warning-foreground' : 'text-success')} /> Using your key <span className="font-mono text-muted-foreground">{current.hint}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              Model <span className="font-mono">{current.model}</span> · {current.lastUsedAt ? `last used ${formatRelative(current.lastUsedAt)}` : 'not used yet'} · encrypted at rest
            </p>
            {failing ? <p className="mt-1 text-xs font-medium text-warning-foreground">Your key hit its rate limit recently. Productlore used the offline model for those requests; it recovers on its own.</p> : null}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" type="button" onClick={() => setEditing(true)}>
              Replace
            </Button>
            <form action={remove}>
              <Button size="sm" variant="ghost" type="submit" className="text-destructive" disabled={removing}>
                {removing ? <Loader2 className="animate-spin" /> : <Trash2 />} Remove
              </Button>
            </form>
          </div>
        </div>
      ) : blocked ? (
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{blocked}</p>
      ) : (
        <form action={action} className="flex flex-col gap-3">
          <ol className="list-decimal space-y-0.5 pl-5 text-xs text-muted-foreground">
            <li>
              Open{' '}
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
                Google AI Studio <ExternalLink className="size-3" />
              </a>{' '}
              and sign in with your Google account.
            </li>
            <li>Click <b className="font-medium text-foreground">Create API key</b> and copy it.</li>
            <li>Paste it below. A free key works; add billing in Google Cloud for higher limits.</li>
          </ol>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label="Gemini API key" hint="Verified with one tiny test call, then stored encrypted. It is never shown again.">
              <Input name="apiKey" type="password" placeholder="AIza… or AQ.…" autoComplete="off" spellCheck={false} required />
            </Field>
            <Field label="Model" hint="Leave as is unless you need a specific model.">
              <Input name="model" defaultValue={current?.model ?? defaultModel} spellCheck={false} />
            </Field>
          </div>
          <div className="flex items-center justify-end gap-2">
            {current ? (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <KeyRound />} {pending ? 'Verifying…' : 'Verify & save'}
            </Button>
          </div>
          <FormMessage state={state} />
        </form>
      )}
      {state.ok && state.message && !editing ? <p className="text-xs text-success">{state.message}</p> : null}
      {removed.message ? <p className="text-xs text-muted-foreground">{removed.message}</p> : null}
      {removed.error ? <FormMessage state={removed} /> : null}
    </div>
  )
}
