import Link from 'next/link'
import { AlertTriangle, ArrowRight, BookOpen, CalendarRange, ChartGantt, CheckCircle2, Clock, GitBranch, Hourglass, ListChecks, MessageCircleQuestion, Repeat, Sparkles, Target, TrendingDown } from 'lucide-react'
import { GetStarted, onboardingState } from '@/components/get-started'
import { HeroAsk } from '@/components/hero-ask'
import { WorkspaceBrief } from '@/components/workspace-brief'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState, Progress } from '@/components/ui/misc'
import { Avatar } from '@/components/ui/overlay'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { today as appToday } from '@/lib/dates'
import { many } from '@/lib/db'
import { listFlags } from '@/lib/queries'
import { currentCycle, listCycles } from '@/lib/services/cycles'
import { loadTimeline } from '@/lib/timeline'
import { HomeTimeline } from '@/components/home-timeline'
import { questionHistory } from '@/lib/services/qa'
import { listTasks } from '@/lib/services/tasks'
import { getWorkspaceSummary } from '@/lib/services/workspace-summary'
import { cn, formatDate, formatRelative } from '@/lib/utils'

export const metadata = { title: 'Home' }

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

const asWhy = (t: string) => `Why did we ${t.charAt(0).toLowerCase()}${t.slice(1).replace(/[.?!]+$/, '')}?`

const FLAG = {
  contradiction: { label: 'Contradicting evidence', icon: AlertTriangle, cls: 'bg-destructive/10 text-destructive' },
  review_overdue: { label: 'Review overdue', icon: Clock, cls: 'bg-warning/15 text-warning-foreground' },
  confidence_decayed: { label: 'Confidence decayed', icon: TrendingDown, cls: 'bg-info/10 text-info' },
} as const

const STATUS_DOT: Record<string, string> = { backlog: 'bg-muted-foreground/40', todo: 'bg-muted-foreground', in_progress: 'bg-info', in_review: 'bg-warning', done: 'bg-success' }

/** Numbered zone heading, so Home reads top to bottom as four clear parts. */
function ZoneTitle({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div className="mb-3.5 flex items-center gap-3">
      <span className="grid size-7 shrink-0 -rotate-6 place-items-center rounded-lg bg-foreground font-display text-[13px] font-bold text-background">{n}</span>
      <h2 className="font-display text-xl font-bold">{title}</h2>
      <span className="hidden text-[13px] text-muted-foreground sm:inline">{hint}</span>
      <span className="ml-2 hidden h-px flex-1 bg-[repeating-linear-gradient(90deg,var(--border)_0_6px,transparent_6px_11px)] md:block" />
    </div>
  )
}

/** A card header with a coloured icon chip; the card's .tone-* sets the colour. */
function CardHead({ icon: Icon, title, href, linkLabel }: { icon: React.ComponentType<{ className?: string }>; title: string; href: string; linkLabel: string }) {
  return (
    <CardHeader className="flex-row items-center justify-between pb-2">
      <CardTitle className="flex items-center gap-2.5 font-display text-base">
        <span className="tone-chip grid size-7 place-items-center rounded-lg">
          <Icon className="size-4" />
        </span>
        {title}
      </CardTitle>
      <Link href={href} className="tone-text group inline-flex items-center gap-1 text-xs font-semibold">
        {linkLabel} <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
      </Link>
    </CardHeader>
  )
}

/** Decorative shapes in the hero; purely visual. */
function HeroDoodles() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 hidden md:block">
      <span className="absolute right-[6%] top-5 size-5 rotate-12 rounded-md bg-sun animate-float [--tilt:12deg]" />
      <span className="absolute right-[44%] top-6 size-3 rounded-full bg-brand-2/50 animate-float [animation-delay:1.2s]" />
      <span className="absolute bottom-6 left-[38%] size-4 rotate-45 border-2 border-primary/40 animate-float [--tilt:45deg] [animation-delay:2.1s]" />
      <svg className="absolute bottom-4 right-[3%] h-10 w-24 text-primary/30" viewBox="0 0 96 40" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M2 30c10-18 20-18 30 0s20 18 30 0 20-18 30 0" />
      </svg>
    </div>
  )
}

/** "From the archives": an older decision and its reasoning, picked at random on each visit. */
function ArchiveCard({ d }: { d: { id: string; title: string; rationale: string; decided_at: string | null; owner_name: string | null } }) {
  return (
    <Link href={`/decisions/${d.id}`} className="tone-sun sticker group relative grid gap-4 overflow-hidden rounded-2xl bg-card p-5 md:grid-cols-[13rem_minmax(0,1fr)_auto] md:items-center">
      <span className="tone-bar absolute -left-10 -top-12 size-36 rounded-full opacity-20" />
      <div className="relative">
        <span className="inline-flex items-center gap-1.5 rounded-full tone-chip px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em]">
          <Hourglass className="size-3.5 group-hover:animate-wiggle" /> From the archives
        </span>
        <p className="mt-2 text-xs text-muted-foreground">
          {d.decided_at ? `On ${formatDate(d.decided_at)}` : 'A while ago'}
          {d.owner_name ? `, ${d.owner_name.split(' ')[0]} decided:` : ', the team decided:'}
        </p>
      </div>
      <div className="relative min-w-0">
        <p className="font-display text-lg font-bold leading-snug">{d.title}</p>
        <blockquote className="mt-1.5 line-clamp-2 border-l-4 border-sun pl-3 text-[13.5px] italic leading-relaxed text-muted-foreground">{d.rationale}</blockquote>
      </div>
      <span className="tone-text relative inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold">
        Read the full story <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-1" />
      </span>
    </Link>
  )
}

/**
 * Home, organised as four zones read top to bottom:
 *   hero (ask) + at-a-glance counters
 *   1 The story so far : AI brief and one decision from the archives
 *   2 Your desk        : my work and what the watcher flagged
 *   3 Roadmap          : the timeline
 *   4 Recently         : latest decisions and questions
 */
export default async function HomePage() {
  const data = await tenantTx('viewer', async (c, ctx) => {
    const stats = (
      await c.query<{ open_tasks: number; overdue_tasks: number; at_risk: number; drafts: number; decisions_30d: number; documents: number; decisions: number }>(
        `select (select count(*)::int from tasks where status not in ('done','cancelled')) as open_tasks,
                (select count(*)::int from tasks where status not in ('done','cancelled') and due_date < current_date) as overdue_tasks,
                (select count(*)::int from assumptions where status = 'at_risk') as at_risk,
                (select count(*)::int from learnings where status = 'draft') + (select count(*)::int from briefs where status = 'draft') as drafts,
                (select count(*)::int from decisions where created_at > now() - interval '30 days') as decisions_30d,
                (select count(*)::int from documents) as documents,
                (select count(*)::int from decisions) as decisions`,
      )
    ).rows[0]!
    const mine = (await listTasks(c, { assignee: ctx.user.id })).filter((t) => t.status !== 'done' && t.status !== 'cancelled')
    const recent = await many<{ id: string; title: string; decided_at: string | null; owner_name: string | null; status: string }>(
      c,
      `select d.id, d.title, d.decided_at::text, u.name as owner_name, d.status from decisions d left join users u on u.id = d.owner_id order by d.decided_at desc nulls last, d.created_at desc limit 5`,
    )
    const archive =
      (
        await many<{ id: string; title: string; rationale: string; decided_at: string | null; owner_name: string | null }>(
          c,
          `select d.id, d.title, d.rationale, d.decided_at::text, u.name as owner_name from decisions d left join users u on u.id = d.owner_id
            where d.status in ('decided', 'superseded') and length(d.rationale) > 20 and coalesce(d.decided_at, d.created_at::date) < current_date - 45
            order by random() limit 1`,
        )
      )[0] ?? null
    return {
      stats,
      mine,
      recent,
      archive,
      flags: (await listFlags(c, { status: 'open' })).slice(0, 6),
      cycle: await currentCycle(c),
      timeline: await loadTimeline(c),
      cycles: (await listCycles(c)).map((x) => ({ id: x.id, name: x.name, start: x.start_date, end: x.end_date, status: x.status })),
      questions: await questionHistory(c, 4),
      brief: await getWorkspaceSummary(c, ctx.workspace.id),
      name: ctx.user.name,
      onboarding: await onboardingState(c),
      canEdit: hasRole(ctx.role, 'editor'),
      isAdmin: hasRole(ctx.role, 'admin'),
    }
  })
  const s = data.stats
  const empty = s.decisions + s.documents === 0
  const today = appToday()
  const c = data.cycle
  const first = data.name.split(' ')[0]
  const strip = [
    { href: '/tasks', label: 'Open tasks', value: s.open_tasks, sub: s.overdue_tasks ? `${s.overdue_tasks} overdue` : 'none overdue', warn: s.overdue_tasks > 0, tone: 'sky', icon: ListChecks, tilt: '-1.5deg' },
    { href: '/assumptions?status=at_risk', label: 'Assumptions at risk', value: s.at_risk, sub: 'flagged by the watcher', warn: s.at_risk > 0, tone: 'sun', icon: Target, tilt: '1deg' },
    { href: '/review', label: 'Awaiting review', value: s.drafts, sub: 'AI drafts for a human', warn: false, tone: 'grape', icon: BookOpen, tilt: '-1deg' },
    { href: '/decisions', label: 'Decisions (30 days)', value: s.decisions_30d, sub: `${s.decisions} in the lore`, warn: false, tone: 'coral', icon: GitBranch, tilt: '1.5deg' },
  ]
  const summary = empty
    ? 'Your lore is a blank page. Connect a source or log your first decision to start the story.'
    : `${s.at_risk ? `${s.at_risk} assumption${s.at_risk === 1 ? ' needs' : 's need'} a second look` : 'No assumption is at risk'}${s.drafts ? `, and ${s.drafts} AI draft${s.drafts === 1 ? ' is' : 's are'} waiting for your review` : ''}.`

  return (
    <div className="flex flex-col gap-8">
      {/* Hero: hello, and the one thing you can always do from here */}
      <section className="relative overflow-hidden rounded-3xl border bg-card px-6 py-7 shadow-sm md:px-9 md:py-9">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(28rem_14rem_at_100%_0%,color-mix(in_oklch,var(--sun)_38%,transparent),transparent_70%),radial-gradient(30rem_16rem_at_0%_100%,color-mix(in_oklch,var(--brand-2)_14%,transparent),transparent_70%)]" />
        <HeroDoodles />
        <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full border bg-background/70 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
              <Sparkles className="size-3.5" /> {greeting()}
            </p>
            <h1 className="mt-3 font-display text-[2.4rem] font-bold leading-[1.05] tracking-tight md:text-[2.9rem]">
              Hey {first}, <span className="marker">what&apos;s the story</span> today?
            </h1>
            <p className="mt-3 max-w-md text-[15px] text-muted-foreground">{summary}</p>
          </div>
          <div className="w-full" data-tour="home-ask">
            <HeroAsk suggestions={data.recent.slice(0, 2).map((d) => asWhy(d.title))} />
          </div>
        </div>
      </section>

      {/* At a glance: four sticker counters, each opening its section */}
      {!empty ? (
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="At a glance">
          {strip.map((x) => (
            <Link
              key={x.href}
              href={x.href}
              style={{ '--tilt': x.tilt } as React.CSSProperties}
              className={cn(`tone-${x.tone}`, 'sticker group relative overflow-hidden rounded-2xl bg-card p-4 [transform:rotate(var(--tilt))] hover:[transform:rotate(0deg)_translate(-2px,-2px)]')}
            >
              <span className="tone-bar absolute -right-6 -top-6 size-20 rounded-full opacity-15 transition-transform duration-300 group-hover:scale-125" />
              <span className="tone-chip relative grid size-9 place-items-center rounded-xl">
                <x.icon className="size-[18px]" />
              </span>
              <p className={cn('relative mt-3 font-display text-4xl font-bold leading-none tabular-nums', x.warn && 'text-warning-foreground')}>{x.value}</p>
              <p className="relative mt-1.5 text-[13px] font-semibold">{x.label}</p>
              <p className="relative text-[11.5px] text-muted-foreground">{x.sub}</p>
            </Link>
          ))}
        </section>
      ) : null}

      <GetStarted s={data.onboarding} canEdit={data.canEdit} isAdmin={data.isAdmin} />

      {/* 1. The story so far */}
      {!data.brief.empty || data.archive ? (
        <section>
          <ZoneTitle n={1} title="The story so far" hint="What the team has been up to, and a page from its past" />
          <div className="flex flex-col gap-5">
            {!data.brief.empty ? (
              <div data-tour="home-brief">
                <WorkspaceBrief initial={data.brief.summary} stale={data.brief.stale} />
              </div>
            ) : null}
            {data.archive ? <ArchiveCard d={data.archive} /> : null}
          </div>
        </section>
      ) : null}

      {/* 2. Your desk */}
      <section>
        <ZoneTitle n={2} title="Your desk" hint="Your tasks, and anything the watcher flagged" />
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Card data-tour="home-mywork" className="tone-sky">
            <CardHead icon={ListChecks} title="My work" href="/tasks" linkLabel="Board" />
            <CardContent className="flex flex-col gap-4">
              {c ? (
                <Link href={`/cycles?id=${c.id}`} className="tone-wash rounded-xl border tone-border p-3 transition hover:-translate-y-px hover:shadow-sm">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2 font-semibold">
                      <Repeat className="tone-text size-4" /> {c.name}
                      <span className="text-xs font-normal text-muted-foreground">
                        <CalendarRange className="mr-1 inline size-3.5" />
                        ends {formatDate(c.end_date)}
                      </span>
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                      {c.done_points}/{c.points} pts
                    </span>
                  </div>
                  <Progress value={c.points ? c.done_points / c.points : 0} tone="brand" className="mt-2 h-2" />
                </Link>
              ) : null}
              {data.mine.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing assigned to you. Pick something from the board.</p>
              ) : (
                <ul className="-mx-2 flex flex-col">
                  {data.mine.slice(0, 7).map((t) => (
                    <li key={t.id}>
                      <Link href={`/tasks?open=${t.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-accent/60">
                        <span className={cn('size-2.5 shrink-0 rounded-full ring-2 ring-card', STATUS_DOT[t.status])} />
                        <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        {t.decision_title ? <span className="hidden max-w-52 truncate text-xs text-muted-foreground 2xl:block">{t.decision_title}</span> : null}
                        {t.due_date ? <span className={cn('shrink-0 text-xs tabular-nums', t.due_date < today ? 'font-semibold text-destructive' : 'text-muted-foreground')}>{formatDate(t.due_date)}</span> : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card data-tour="home-attention" className="tone-sun">
            <CardHead icon={Target} title="Needs attention" href="/assumptions?status=at_risk" linkLabel="Assumptions" />
            <CardContent>
              {data.flags.length === 0 ? (
                <EmptyState icon={CheckCircle2} title="All clear" description="No assumption is contradicted, overdue or decaying." className="tone-mint py-8" />
              ) : (
                <ul className="-mx-2 flex flex-col">
                  {data.flags.map((f) => {
                    const st = FLAG[f.kind as keyof typeof FLAG] ?? FLAG.contradiction
                    return (
                      <li key={f.id}>
                        <Link href={`/assumptions/${f.assumption_id}`} className="flex items-start gap-3 rounded-lg px-2 py-2 transition hover:bg-accent/60">
                          <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg', st.cls)}>
                            <st.icon className="size-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{f.statement}</span>
                            <span className="text-[11px] text-muted-foreground">
                              {st.label} · {formatRelative(f.created_at)}
                            </span>
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* 3. Roadmap */}
      <section>
        <ZoneTitle n={3} title="Roadmap" hint="Tasks, cycles and decisions on one line. Drag to reschedule." />
        <Card data-tour="home-timeline" className="tone-sky">
          <CardHead icon={ChartGantt} title="Timeline" href="/timeline" linkLabel="Full roadmap" />
          <CardContent>
            <HomeTimeline items={data.timeline.lanes.flatMap((l) => l.items.map((i) => ({ ...i, lane: l.name })))} cycles={data.cycles} today={data.timeline.today} editable={data.canEdit} />
          </CardContent>
        </Card>
      </section>

      {/* 4. Recently */}
      <section>
        <ZoneTitle n={4} title="Recently" hint="The latest decisions, and what people asked" />
        <div className="grid gap-5 xl:grid-cols-2">
          <Card className="tone-coral">
            <CardHead icon={GitBranch} title="Recent decisions" href="/decisions" linkLabel="Decision log" />
            <CardContent>
              {data.recent.length === 0 ? (
                <p className="text-sm text-muted-foreground">No decisions yet. Press D to log one.</p>
              ) : (
                <ol className="relative ml-1 flex flex-col border-l-2 border-dashed tone-border">
                  {data.recent.map((d) => (
                    <li key={d.id} className="relative">
                      <span className="tone-bar absolute -left-[7px] top-3.5 size-3 rounded-full ring-4 ring-card" />
                      <Link href={`/decisions/${d.id}`} className="ml-3 flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-accent/60">
                        <span className="w-[4.5rem] shrink-0 text-xs tabular-nums text-muted-foreground">{formatDate(d.decided_at)}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{d.title}</span>
                        {d.owner_name ? <Avatar name={d.owner_name} size="xs" className="ring-0" /> : null}
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>

          <Card className="tone-berry">
            <CardHead icon={MessageCircleQuestion} title="Recently asked" href="/ask" linkLabel="Ask why" />
            <CardContent>
              {data.questions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{data.recent[0] ? `Try “${asWhy(data.recent[0].title)}”` : 'Ask your first why-question.'}</p>
              ) : (
                <ul className="-mx-2 flex flex-col gap-1">
                  {data.questions.map((q) => (
                    <li key={q.key}>
                      <Link href={`/ask?q=${encodeURIComponent(q.question)}&run=1`} className="group flex items-center gap-3 rounded-xl px-2 py-2 text-sm transition hover:bg-accent/60">
                        <span className="tone-chip grid size-7 shrink-0 place-items-center rounded-full font-display text-sm font-bold transition-transform group-hover:rotate-12">?</span>
                        <span className="min-w-0 flex-1 truncate">{q.question}</span>
                        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold', q.status === 'answered' ? 'bg-success/12 text-success' : 'bg-muted text-muted-foreground')}>
                          {q.status === 'answered' ? 'answered' : 'no evidence'}
                        </span>
                        <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{formatRelative(q.lastAskedAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  )
}
