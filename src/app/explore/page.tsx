import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AlertTriangle, ArrowRight, BookOpen, Bot, CheckCircle2, Clock, CreditCard, Database, FlaskConical, GitBranch, KanbanSquare, LineChart, Loader2, Sparkles, Target } from 'lucide-react'
import { SourceIcon } from '@/components/claims'
import { Logo } from '@/components/sidebar'
import { ExploreSignIn } from './sign-in'
import { getSessionUser } from '@/lib/auth/session'
import { type ExploreWorkspace, loadExplore } from '@/lib/explore'
import { DEMO_PASSWORD } from '@/lib/seed/demo-data'
import { PACKS } from '@/lib/seed/packs'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Explore demo workspaces' }
export const dynamic = 'force-dynamic'

const LOOK: Record<string, { icon: React.ComponentType<{ className?: string }>; hue: string }> = {
  saas: { icon: LineChart, hue: 'from-orange-500 to-rose-500' },
  'pm-saas': { icon: KanbanSquare, hue: 'from-sky-500 to-cyan-500' },
  billing: { icon: CreditCard, hue: 'from-emerald-500 to-teal-500' },
  'ai-agent': { icon: Bot, hue: 'from-fuchsia-500 to-pink-500' },
}

const STATUS: Record<string, string> = {
  decided: 'bg-success/12 text-success',
  proposed: 'bg-info/10 text-info',
  revisit: 'bg-warning/15 text-warning-foreground',
  superseded: 'bg-muted text-muted-foreground',
  active: 'bg-primary/10 text-primary',
  at_risk: 'bg-warning/15 text-warning-foreground',
  validated: 'bg-success/12 text-success',
  invalidated: 'bg-destructive/10 text-destructive',
  completed: 'bg-success/12 text-success',
  running: 'bg-info/10 text-info',
  planned: 'bg-muted text-muted-foreground',
}
const label = (s: string) => s.replace('_', ' ')

function Pill({ s }: { s: string }) {
  return <span className={cn('shrink-0 rounded px-1.5 py-px text-[10.5px] font-medium capitalize', STATUS[s] ?? 'bg-muted text-muted-foreground')}>{label(s)}</span>
}

function fmt(d: string | null) {
  return d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''
}

export default async function ExplorePage() {
  const showDemo = process.env.NODE_ENV !== 'production' || process.env.SHOW_DEMO_LOGINS === 'true'
  if (!showDemo) notFound()
  const [all, user] = await Promise.all([loadExplore(), getSessionUser()])
  const totals = all.reduce(
    (a, w) => ({ decisions: a.decisions + w.counts.decisions, assumptions: a.assumptions + w.counts.assumptions, experiments: a.experiments + w.counts.experiments, sources: a.sources + w.counts.sources }),
    { decisions: 0, assumptions: 0, experiments: 0, sources: 0 },
  )
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur-xl">
        <div className="flex h-14 w-full max-w-[1680px] items-center justify-between gap-4 px-4 md:px-8">
          <Link href={user ? '/dashboard' : '/login'}>
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 text-sm md:flex">
            {all.map((w) => (
              <a key={w.key} href={`#${w.key}`} className="rounded-md px-2.5 py-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground">
                {w.name}
              </a>
            ))}
          </nav>
          <Link href={user ? '/dashboard' : '/login'} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-sm font-medium text-white shadow-sm">
            {user ? 'Back to my workspace' : 'Sign in'} <ArrowRight className="size-4" />
          </Link>
        </div>
      </header>

      <main className="w-full max-w-[1680px] px-4 pb-20 md:px-8">
        <section className="py-10">
          <p className="text-sm font-medium text-primary">Explore Productlore</p>
          <h1 className="mt-1 max-w-3xl text-3xl font-semibold tracking-tight md:text-4xl">Four real-looking product teams. Every decision, assumption and experiment, in one place.</h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Browse what each demo workspace contains, then open any of them with one click as an owner, member or read-only viewer. All people and companies are fictional.
          </p>
          <div className="mt-6 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Decisions', totals.decisions, GitBranch],
              ['Live assumptions', totals.assumptions, Target],
              ['Experiments', totals.experiments, FlaskConical],
              ['Sources', totals.sources, Database],
            ].map(([l, v, I]) => {
              const Icon = I as React.ComponentType<{ className?: string }>
              return (
                <div key={l as string} className="rounded-xl border bg-card px-4 py-3 shadow-xs">
                  <Icon className="mb-1 size-4 text-primary" />
                  <p className="text-2xl font-semibold tabular-nums">{v as number}</p>
                  <p className="text-xs text-muted-foreground">{l as string}</p>
                </div>
              )
            })}
          </div>
        </section>

        {/* Overview cards */}
        <section className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
          {all.map((w) => {
            const L = LOOK[w.key] ?? LOOK.saas!
            return (
              <a key={w.key} href={`#${w.key}`} className="group flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition hover:-translate-y-0.5 hover:shadow-md">
                <div className={cn('flex items-center gap-3 bg-gradient-to-br px-5 py-4 text-white', L.hue)}>
                  <span className="grid size-10 place-items-center rounded-xl bg-white/20">
                    <L.icon className="size-5" />
                  </span>
                  <div>
                    <p className="font-semibold">{w.name}</p>
                    <p className="text-xs text-white/85">{w.areas.length} product areas</p>
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-3 p-5">
                  <p className="text-sm leading-relaxed text-muted-foreground">{w.brief?.headline ?? PACKS[w.key as keyof typeof PACKS]?.tagline}</p>
                  <div className="mt-auto grid grid-cols-3 gap-2 text-center text-xs">
                    <span className="rounded-lg bg-muted/50 py-2">
                      <b className="block text-base">{w.counts.decisions}</b> decisions
                    </span>
                    <span className="rounded-lg bg-muted/50 py-2">
                      <b className="block text-base">{w.counts.assumptions}</b> assumptions
                    </span>
                    <span className="rounded-lg bg-muted/50 py-2">
                      <b className="block text-base">{w.counts.experiments}</b> experiments
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-sm font-medium text-primary">
                    See everything <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
                  </span>
                </div>
              </a>
            )
          })}
        </section>

        {all.map((w) => (
          <WorkspaceSection key={w.key} w={w} signedIn={Boolean(user)} />
        ))}
      </main>
    </div>
  )
}

function WorkspaceSection({ w, signedIn }: { w: ExploreWorkspace; signedIn: boolean }) {
  const L = LOOK[w.key] ?? LOOK.saas!
  const tagline = PACKS[w.key as keyof typeof PACKS]?.tagline
  return (
    <section id={w.key} className="scroll-mt-20 pt-14">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b pb-4">
        <div className="flex items-center gap-3">
          <span className={cn('grid size-11 place-items-center rounded-xl bg-gradient-to-br text-white', L.hue)}>
            <L.icon className="size-5" />
          </span>
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">{w.name}</h2>
            <p className="text-sm text-muted-foreground">{tagline}</p>
          </div>
        </div>
        {!signedIn ? <ExploreSignIn logins={w.logins} password={DEMO_PASSWORD} /> : null}
      </div>

      {w.brief ? (
        <div className="mb-5 flex gap-3 rounded-xl border bg-card p-4">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand">
            <Sparkles className="size-3.5 text-white" />
          </span>
          <div>
            <p className="font-medium">{w.brief.headline}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{w.brief.summary}</p>
          </div>
        </div>
      ) : null}

      <div className="mb-5 flex flex-wrap gap-1.5">
        {w.areas.map((a) => (
          <span key={a} className="rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground">
            {a}
          </span>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="Decisions" icon={GitBranch} count={w.counts.decisions} className="xl:col-span-2">
          <ol className="divide-y">
            {w.decisions.map((d) => (
              <li key={d.title} className="flex gap-4 py-2.5">
                <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{fmt(d.date)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{d.title}</span>
                    <Pill s={d.status} />
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{d.choice}</span>
                </span>
                {d.area ? <span className="hidden shrink-0 text-xs text-muted-foreground lg:block">{d.area}</span> : null}
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title="Assumptions" icon={Target} count={w.counts.assumptions} extra={w.counts.atRisk ? <span className="inline-flex items-center gap-1 text-xs text-warning-foreground"><AlertTriangle className="size-3" /> {w.counts.atRisk} at risk</span> : null}>
          <ul className="flex flex-col gap-2">
            {w.assumptions.map((a) => (
              <li key={a.statement} className="flex items-start gap-2.5 rounded-lg border p-2.5">
                <span className="mt-0.5 w-9 shrink-0 text-center text-xs font-semibold tabular-nums">{Math.round(a.confidence * 100)}%</span>
                <span className="min-w-0 flex-1 text-[13px] leading-snug">{a.statement}</span>
                <Pill s={a.status} />
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Experiments & launches" icon={FlaskConical} count={w.counts.experiments} extra={w.counts.running ? <span className="inline-flex items-center gap-1 text-xs text-info"><Loader2 className="size-3" /> {w.counts.running} running</span> : null}>
          <ul className="flex flex-col gap-2">
            {w.experiments.map((e) => (
              <li key={e.title} className="rounded-lg border p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-medium leading-snug">{e.title}</span>
                  <Pill s={e.status} />
                </div>
                <p className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Clock className="size-3" /> {fmt(e.start)} → {fmt(e.end)}
                  {e.measured ? (
                    <span className="inline-flex items-center gap-1">
                      · <CheckCircle2 className="size-3 text-success" /> {e.met}/{e.measured} metrics met
                    </span>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Sources" icon={Database} count={w.counts.sources}>
          <ul className="flex flex-col gap-1.5">
            {w.sources.map((s) => (
              <li key={s.title} className="flex items-center gap-2 text-[13px]">
                <SourceIcon kind={s.type} />
                <span className="min-w-0 flex-1 truncate">{s.title}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{fmt(s.date)}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Learning library" icon={BookOpen} count={w.counts.learnings}>
          {w.learnings.length ? (
            w.learnings.map((l) => (
              <div key={l.title} className="rounded-lg border p-2.5">
                <p className="text-[13px] font-medium">{l.title}</p>
                <p className="mt-0.5 line-clamp-3 text-xs text-muted-foreground">{l.summary}</p>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No published retros yet.</p>
          )}
        </Panel>
      </div>
    </section>
  )
}

function Panel({ title, icon: Icon, count, extra, children, className }: { title: string; icon: React.ComponentType<{ className?: string }>; count: number; extra?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="size-4 text-primary" /> {title}
          <span className="rounded bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{count}</span>
        </p>
        {extra}
      </div>
      {children}
    </div>
  )
}
