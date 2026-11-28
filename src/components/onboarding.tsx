'use client'

import { useActionState } from 'react'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { Bot, CreditCard, KanbanSquare, LineChart, Trash2 } from 'lucide-react'
import { loadSampleAction, removeSampleAction } from '@/app/actions/assist'
import { FormMessage, SubmitButton } from '@/components/form'
import { Card, CardContent } from '@/components/ui/card'
import type { FormState } from '@/lib/actions'
import { useQuickLog } from '@/components/quick-log'
import { Button } from '@/components/ui/button'
import { PenLine } from 'lucide-react'

const PACKS = [
  {
    key: 'ai-agent',
    icon: Bot,
    name: 'Building an AI agent',
    text: 'An AI support agent from PRD to pilot: RAG vs fine-tuning, model choice, evals, a prompt-injection red-team, rollout and cost.',
  },
  {
    key: 'saas',
    icon: LineChart,
    name: 'SaaS product',
    text: 'A B2B analytics SaaS: usage-based pricing, an onboarding experiment, mobile scope and enterprise readiness.',
  },
  {
    key: 'pm-saas',
    icon: KanbanSquare,
    name: 'Project management SaaS',
    text: 'A team-collaboration SaaS: trial length, work-email signup, real-time co-editing, calendar sync and search performance.',
  },
  {
    key: 'billing',
    icon: CreditCard,
    name: 'Payments & billing SaaS',
    text: 'A subscription billing platform: wallet checkout, smart payment retries, sales tax, EU invoices and daily payouts.',
  },
] as const

export function SampleProjects({ loaded }: { loaded: string[] }) {
  const router = useRouter()
  const [state, action] = useActionState<FormState, FormData>(loadSampleAction, {})
  useEffect(() => {
    if (state.ok) router.refresh()
  }, [state.ok, router])
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {PACKS.map((p) => {
          const isLoaded = loaded.some((n) => n.startsWith(p.key))
          return (
            <Card key={p.key} className="bg-muted/20">
              <CardContent className="flex h-full flex-col gap-2 p-4">
                <p className="flex items-center gap-2 font-medium">
                  <p.icon className="size-4 text-primary" /> {p.name}
                </p>
                <p className="flex-1 text-sm text-muted-foreground">{p.text}</p>
                <form action={action}>
                  <input type="hidden" name="pack" value={p.key} />
                  <SubmitButton size="sm" variant="outline" disabled={isLoaded} pendingText="Loading sample…">
                    {isLoaded ? 'Loaded' : 'Load sample project'}
                  </SubmitButton>
                </form>
              </CardContent>
            </Card>
          )
        })}
      </div>
      <FormMessage state={state} />
    </div>
  )
}

export function RemoveSampleButton() {
  const router = useRouter()
  const [state, action] = useActionState<FormState, FormData>(() => removeSampleAction(), {})
  useEffect(() => {
    if (state.ok) router.refresh()
  }, [state.ok, router])
  return (
    <form action={action} className="flex items-center gap-2">
      <SubmitButton size="sm" variant="outline" pendingText="Removing…">
        <Trash2 /> Remove sample data
      </SubmitButton>
      {state.error ? <span className="text-xs text-destructive">{state.error}</span> : null}
    </form>
  )
}

export function QuickLogInline({ label = 'Log a decision' }: { label?: string }) {
  const { open, canEdit } = useQuickLog()
  if (!canEdit) return null
  return (
    <Button size="sm" variant="outline" onClick={open}>
      <PenLine /> {label}
    </Button>
  )
}
