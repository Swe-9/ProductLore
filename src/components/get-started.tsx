import Link from 'next/link'
import { Check, Circle } from 'lucide-react'
import { QuickLogInline, RemoveSampleButton, SampleProjects } from '@/components/onboarding'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Kbd } from '@/components/ui/dialog'
import { Ring } from '@/components/ui/misc'
import type { Queryable } from '@/lib/db'
import { maybeOne, many } from '@/lib/db'
import { cn } from '@/lib/utils'

export interface OnboardingState {
  sources: number
  connectors: number
  decisions: number
  assumptions: number
  questions: number
  members: number
  sampleAreas: string[]
}

export async function onboardingState(c: Queryable): Promise<OnboardingState> {
  const r = await maybeOne<Omit<OnboardingState, 'sampleAreas'>>(
    c,
    `select (select count(*)::int from documents) as sources, (select count(*)::int from connectors) as connectors,
            (select count(*)::int from decisions) as decisions, (select count(*)::int from assumptions) as assumptions,
            (select count(*)::int from qa_logs) as questions, (select count(*)::int from memberships) as members`,
  )
  const sample = await many<{ name: string }>(c, `select name from product_areas where is_sample order by name`)
  return { ...r!, sampleAreas: sample.map((s) => s.name) }
}

/** Sample area names -> pack keys (for the "Loaded" state of the sample cards). */
function loadedPacks(names: string[]): string[] {
  const out: string[] = []
  if (names.some((n) => /Discovery & Scope|Architecture & Models|Evals & Safety/.test(n))) out.push('ai-agent')
  if (names.some((n) => /Pricing & Packaging|Onboarding|Enterprise Readiness/.test(n))) out.push('saas')
  if (names.some((n) => /Trials & Growth|Collaboration|Performance & Reliability/.test(n))) out.push('pm-saas')
  if (names.some((n) => /Checkout|Dunning & Recovery|Payouts & Reporting/.test(n))) out.push('billing')
  return out
}

export function GetStarted({ s, canEdit, isAdmin }: { s: OnboardingState; canEdit: boolean; isAdmin: boolean }) {
  const steps = [
    {
      done: s.sources > 0 || s.connectors > 0,
      title: 'Connect your first source',
      text: 'Slack channels and Google Drive folders where decisions are discussed. Productlore answers only from what it has ingested.',
      action: canEdit ? (
        <Link href="/sources/connect" className="text-sm font-medium text-primary hover:underline">
          Connect Slack or Drive
        </Link>
      ) : null,
    },
    {
      done: s.decisions > 0,
      title: 'Log your first decision',
      text: (
        <>
          Press <Kbd>D</Kbd> anywhere, or type <code className="rounded bg-muted px-1">/decision</code> in Slack. Paste a thread and AI drafts the fields.
        </>
      ),
      action: <QuickLogInline />,
    },
    {
      done: s.assumptions > 0,
      title: 'Record an assumption to watch',
      text: 'Productlore flags new evidence that contradicts it and lets its confidence decay until someone re-checks it.',
      action: canEdit ? (
        <Link href="/assumptions/new" className="text-sm font-medium text-primary hover:underline">
          Add assumption
        </Link>
      ) : null,
    },
    {
      done: s.questions > 0,
      title: 'Ask a “why” question',
      text: 'Every answer is cited, and Productlore says “not enough evidence” rather than guessing.',
      action: (
        <Link href="/ask" className="text-sm font-medium text-primary hover:underline">
          Ask why
        </Link>
      ),
    },
    {
      done: s.members > 1,
      title: 'Invite a teammate',
      text: 'Memory works best when the whole product team contributes.',
      action: isAdmin ? (
        <Link href="/settings" className="text-sm font-medium text-primary hover:underline">
          Invite
        </Link>
      ) : null,
    },
  ]
  const done = steps.filter((x) => x.done).length
  if (done === steps.length && s.sampleAreas.length === 0) return null
  const firstOpen = steps.findIndex((x) => !x.done)
  const fresh = s.decisions === 0 && s.sources === 0

  // Compact mode once the workspace is in use: one row, next step highlighted.
  if (!fresh) {
    const next = steps[firstOpen]
    return (
      <Card id="get-started" className="animate-fade-up overflow-hidden">
        <div className="flex flex-wrap items-center gap-4 p-4">
          <Ring value={done / steps.length} size={46} stroke={4.5} label={`${done}/${steps.length}`} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{next ? `Next: ${next.title}` : 'Setup complete'}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {steps.map((st) => (
                <span
                  key={st.title}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
                    st.done ? 'border-success/25 bg-success/10 text-success' : st === next ? 'border-primary/30 bg-primary/10 text-primary' : 'text-muted-foreground',
                  )}
                >
                  {st.done ? <Check className="size-3" /> : <Circle className="size-3" />}
                  {st.title.replace(/^(Connect|Log|Record|Ask|Invite) (your first |an? |a “)?/i, '').replace(/”/g, '')}
                </span>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {next?.action}
            {s.sampleAreas.length && isAdmin ? <RemoveSampleButton /> : null}
          </div>
        </div>
      </Card>
    )
  }

  return (
    <Card id="get-started" className="relative overflow-hidden border-primary/25 shadow-md animate-fade-up">
      <div className="bg-brand absolute inset-x-0 top-0 h-1" />
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Ring value={done / steps.length} size={46} stroke={4.5} label={`${done}/${steps.length}`} />
            <div>
              <CardTitle className="text-base">Get started with Productlore</CardTitle>
              <CardDescription>
                {done} of {steps.length} done · about 5 minutes
              </CardDescription>
            </div>
          </div>
          {s.sampleAreas.length && isAdmin ? <RemoveSampleButton /> : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {done < steps.length ? (
          <ol className="stagger flex flex-col gap-2">
            {steps.map((st, i) => (
              <li
                key={st.title}
                style={{ '--i': i } as React.CSSProperties}
                className={cn('flex items-start gap-3 rounded-xl border p-3.5 transition', i === firstOpen ? 'border-primary/30 bg-accent/50 shadow-sm' : 'bg-card')}
              >
                {st.done ? (
                  <Check className="mt-0.5 size-5 shrink-0 rounded-full bg-success p-0.5 text-white animate-pop" />
                ) : (
                  <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold', i === firstOpen ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground')}>{i + 1}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm font-medium', st.done && 'text-muted-foreground line-through')}>{st.title}</p>
                  {!st.done ? <p className="text-sm text-muted-foreground">{st.text}</p> : null}
                </div>
                {!st.done ? <div className="shrink-0">{st.action}</div> : null}
              </li>
            ))}
          </ol>
        ) : null}
        {canEdit ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">{s.decisions === 0 ? 'Not ready to connect yet? Explore with a sample project' : 'Sample projects'}</p>
            <p className="text-sm text-muted-foreground">
              Loads realistic decisions, assumptions, Slack/Drive/Jira sources and experiments into this workspace, marked as sample data so you can remove them later. Retro and brief drafts arrive in the review queue
              after about a minute.
            </p>
            <SampleProjects loaded={loadedPacks(s.sampleAreas)} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
