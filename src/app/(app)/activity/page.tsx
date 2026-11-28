import Link from 'next/link'
import {
  Activity,
  AlertTriangle,
  Building2,
  CalendarRange,
  CheckCircle2,
  Database,
  Download,
  FileText,
  FlaskConical,
  GitBranch,
  KeyRound,
  Layers,
  Link2,
  ListChecks,
  MessageCircleQuestion,
  MessageSquare,
  Mic,
  Paperclip,
  Pencil,
  Plug,
  Radar,
  RefreshCw,
  Repeat,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tags,
  Target,
  Trash2,
  Unlink,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react'
import { SourceIcon } from '@/components/claims'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Select } from '@/components/ui/input'
import { EmptyState, PageHeader } from '@/components/ui/misc'
import { Avatar } from '@/components/ui/overlay'
import { tenantTx } from '@/lib/auth/session'
import { many } from '@/lib/db'
import { env } from '@/lib/env'
import { cn } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

export const metadata = { title: 'Activity' }

interface Ev {
  id: string
  action: string
  entity: string
  entity_id: string | null
  data: Record<string, unknown>
  created_at: string
  actor_id: string | null
  actor: string | null
  label: string | null
  /** False when the record was deleted later (then the entry is not a link). */
  live: boolean
}

const KINDS = ['all', 'work', 'memory', 'review', 'sources', 'people'] as const
type Kind = (typeof KINDS)[number]
const KIND_LABEL: Record<Kind, string> = { all: 'All activity', work: 'Tasks, cycles & meetings', memory: 'Decisions, assumptions & experiments', review: 'AI drafts & review', sources: 'Sources & ingestion', people: 'Members & settings' }
const PAGE = 100

type Icon = React.ComponentType<{ className?: string }>
interface View {
  icon: Icon
  tone: string
  kind: Exclude<Kind, 'all'>
  text: React.ReactNode
  href?: string
}

const T = {
  brand: 'bg-primary/10 text-primary',
  info: 'bg-info/10 text-info',
  ok: 'bg-success/12 text-success',
  warn: 'bg-warning/15 text-warning-foreground',
  bad: 'bg-destructive/10 text-destructive',
  muted: 'bg-muted text-muted-foreground',
  ai: 'bg-brand text-white',
}

const DELETED: Record<string, string> = {
  decisions: 'decision', decision: 'decision', assumptions: 'assumption', experiments: 'experiment', learnings: 'learning', briefs: 'context brief',
  documents: 'source', product_areas: 'product area', product_area: 'product area', connectors: 'connector', connector: 'connector',
  tasks: 'task', meetings: 'meeting', cycles: 'cycle', comments: 'comment', attachments: 'attachment',
}
const DELETED_KIND: Record<string, View['kind']> = { tasks: 'work', meetings: 'work', cycles: 'work', comments: 'work', documents: 'sources', connectors: 'sources', connector: 'sources', attachments: 'sources', learnings: 'review', briefs: 'review' }

const b = (s: unknown) => (s ? <b>{String(s)}</b> : null)
const status = (s: unknown) => String(s ?? '').replace(/_/g, ' ')

/** Human description of one audit event. Every action the app records has an entry. */
function describe(e: Ev): View | null {
  const d = e.data
  const title = (d.title as string | undefined) ?? e.label ?? ''
  const id = e.entity_id
  const doc = id && e.entity === 'document' ? `/sources/${id}` : undefined
  const recordHref = (entity: string) => (id ? ({ decision: `/decisions/${id}`, assumption: `/assumptions/${id}`, experiment: `/experiments/${id}`, task: `/tasks?open=${id}`, learning: `/library/${id}`, brief: `/briefs/${id}`, meeting: `/meetings/${id}`, cycle: `/cycles?id=${id}` } as Record<string, string>)[entity] : undefined)
  switch (e.action) {
    // Sources & ingestion
    case 'connector.synced':
      return { icon: Database, tone: T.info, kind: 'sources', href: doc, text: <>Synced {b(title)}{d.connector ? <> from {String(d.connector)}</> : null}</> }
    case 'document.uploaded':
      return { icon: Upload, tone: T.info, kind: 'sources', href: doc, text: <>Uploaded {b(title)}</> }
    case 'document.screened':
      return d.quarantined
        ? { icon: ShieldAlert, tone: T.bad, kind: 'sources', href: doc, text: <>Prompt injection detected in {b(title)}. Quarantined, it never reaches the model ({Math.round(Number(d.risk) * 100)}% risk)</> }
        : { icon: ShieldCheck, tone: T.ok, kind: 'sources', href: doc, text: <>Screened {b(title)}: clean</> }
    case 'document.indexed':
      return { icon: Layers, tone: T.brand, kind: 'sources', href: doc, text: <>Indexed {b(title)} into {String(d.chunks ?? 0)} searchable chunk{Number(d.chunks) === 1 ? '' : 's'}</> }
    case 'connector.created':
      return { icon: Plug, tone: T.info, kind: 'sources', href: '/settings#connectors', text: <>Connected {b(d.name ?? d.kind ?? 'a source')}</> }
    case 'connector.configured':
      return { icon: Plug, tone: T.muted, kind: 'sources', href: '/settings#connectors', text: <>Changed connector settings{d.name ? <> for {b(d.name)}</> : null}</> }
    case 'connector.deleted':
      return { icon: Plug, tone: T.bad, kind: 'sources', text: <>Disconnected {b(d.name ?? d.kind ?? 'a connector')}</> }
    case 'connector.sync_failed':
      return { icon: AlertTriangle, tone: T.bad, kind: 'sources', href: '/settings#connectors', text: <>A sync failed{d.error ? <>: {String(d.error).slice(0, 140)}</> : null}</> }
    case 'connector.tasks_synced':
      return { icon: RefreshCw, tone: T.info, kind: 'work', href: '/tasks', text: <>Synced issues with {String(d.kind ?? 'the tracker')}: {Number(d.created ?? 0)} new, {Number(d.updated ?? 0)} updated, {Number(d.pushed ?? 0)} pushed back</> }
    case 'attachment.added':
      return { icon: Paperclip, tone: T.muted, kind: 'sources', text: <>Attached {b(d.fileName ?? 'a file')}</> }
    case 'workspace.reindex':
      return { icon: RefreshCw, tone: T.muted, kind: 'sources', text: <>Re-indexed the workspace</> }

    // Decisions, assumptions, experiments
    case 'decision.created':
      return { icon: GitBranch, tone: T.brand, kind: 'memory', href: recordHref('decision'), text: <>Logged decision {b(title)}</> }
    case 'decision.updated':
      return { icon: Pencil, tone: T.muted, kind: 'memory', href: recordHref('decision'), text: <>Edited decision {b(title)}{d.status ? <> (now {status(d.status)})</> : null}</> }
    case 'assumption.created':
      return { icon: Target, tone: T.brand, kind: 'memory', href: recordHref('assumption'), text: <>Added assumption {b(title)}</> }
    case 'assumption.updated':
      return { icon: Pencil, tone: T.muted, kind: 'memory', href: recordHref('assumption'), text: <>Edited assumption {b(title)}</> }
    case 'assumption.revalidated':
      return { icon: CheckCircle2, tone: T.ok, kind: 'memory', href: recordHref('assumption'), text: <>Re-validated {b(title)}{d.confidence !== undefined ? <> at {Math.round(Number(d.confidence) * 100)}% confidence</> : null}</> }
    case 'assumptions.watch':
      return Number(d.flagsCreated) > 0
        ? { icon: Radar, tone: T.warn, kind: 'memory', href: '/assumptions?status=at_risk', text: <>Assumption watcher raised <b>{String(d.flagsCreated)} flag{Number(d.flagsCreated) === 1 ? '' : 's'}</b> after checking {String(d.assumptionsChecked ?? 0)} assumptions against new evidence</> }
        : { icon: Radar, tone: T.muted, kind: 'memory', text: <>Assumption watcher checked {String(d.assumptionsChecked ?? 0)} assumptions: nothing new</> }
    case 'flag.confirmed':
      return { icon: AlertTriangle, tone: T.bad, kind: 'memory', text: <>Confirmed contradicting evidence. The assumption is now <b>invalidated</b></> }
    case 'flag.dismissed':
      return { icon: CheckCircle2, tone: T.muted, kind: 'memory', text: <>Dismissed a watcher flag</> }
    case 'evidence.linked':
      return { icon: Link2, tone: T.muted, kind: 'memory', href: recordHref(e.entity), text: <>Linked evidence{d.stance ? <> ({String(d.stance)})</> : null} to {e.entity} {b(e.label)}</> }
    case 'evidence.unlinked':
      return { icon: Unlink, tone: T.muted, kind: 'memory', href: recordHref(e.entity), text: <>Removed evidence from {e.entity} {b(e.label)}</> }
    case 'experiment.created':
      return { icon: FlaskConical, tone: T.brand, kind: 'memory', href: recordHref('experiment'), text: <>Planned experiment {b(title)}</> }
    case 'experiment.updated':
      return { icon: FlaskConical, tone: T.muted, kind: 'memory', href: recordHref('experiment'), text: <>Updated experiment {b(title)}{d.status ? <> (now {status(d.status)})</> : null}</> }
    case 'experiment.rescheduled':
      return { icon: CalendarRange, tone: T.muted, kind: 'memory', href: recordHref('experiment'), text: <>Rescheduled {b(title || 'an experiment')} on the roadmap</> }
    case 'question.asked':
      return { icon: MessageCircleQuestion, tone: T.info, kind: 'memory', text: <>Asked {b(d.question)}</> }

    // Work
    case 'task.created':
      return { icon: ListChecks, tone: T.brand, kind: 'work', href: recordHref('task'), text: <>Created task {b(title)}</> }
    case 'task.updated':
      return { icon: Pencil, tone: T.muted, kind: 'work', href: recordHref('task'), text: <>Edited task {b(title)}</> }
    case 'task.moved':
      return { icon: d.status === 'done' ? CheckCircle2 : ListChecks, tone: d.status === 'done' ? T.ok : T.muted, kind: 'work', href: recordHref('task'), text: <>{d.status === 'done' ? 'Completed' : 'Moved'} {b(title || 'a task')}{d.status && d.status !== 'done' ? <> to {b(status(d.status))}</> : null}</> }
    case 'cycle.created':
      return { icon: Repeat, tone: T.brand, kind: 'work', href: recordHref('cycle'), text: <>Created cycle {b(title)}</> }
    case 'cycle.started':
      return { icon: Repeat, tone: T.info, kind: 'work', href: recordHref('cycle'), text: <>Started {b(title || 'a cycle')}</> }
    case 'cycle.completed':
      return { icon: CheckCircle2, tone: T.ok, kind: 'work', href: recordHref('cycle'), text: <>Completed {b(title || 'a cycle')}{Number(d.rolledOver) ? `, moved ${d.rolledOver} unfinished task${d.rolledOver === 1 ? '' : 's'}` : ''}</> }
    case 'comment.added':
      return { icon: MessageSquare, tone: T.info, kind: 'work', href: id ? recordHref(e.entity) : undefined, text: <>Commented on {e.entity} {b(title)}</> }
    case 'meeting.started':
      return { icon: Mic, tone: T.brand, kind: 'work', href: recordHref('meeting'), text: <>Started meeting {b(title)}</> }
    case 'meeting.ended':
      return { icon: Mic, tone: T.muted, kind: 'work', href: recordHref('meeting'), text: <>Ended meeting {b(title)}{Number(d.proposals) ? ` · ${d.proposals} proposals extracted` : ''}</> }

    // AI drafts & review
    case 'learning.drafted':
      return { icon: Sparkles, tone: T.ai, kind: 'review', href: recordHref('learning'), text: <>AI drafted retro {b(title)}. Waiting for human review</> }
    case 'brief.drafted':
      return { icon: Sparkles, tone: T.ai, kind: 'review', href: recordHref('brief'), text: <>AI drafted context brief {b(title)}. Waiting for human review</> }
    case 'learning.edited':
      return { icon: Pencil, tone: T.muted, kind: 'review', href: recordHref('learning'), text: <>Edited the draft {b(title)}</> }
    case 'learning.publish':
    case 'brief.publish':
      return { icon: CheckCircle2, tone: T.ok, kind: 'review', href: recordHref(e.entity), text: <>Approved and published {b(title)}</> }
    case 'learning.reject':
    case 'brief.reject':
      return { icon: XCircle, tone: T.muted, kind: 'review', text: <>Rejected draft {b(title)}</> }

    // People & settings
    case 'workspace.created':
      return { icon: Building2, tone: T.brand, kind: 'people', text: <>Created the workspace</> }
    case 'workspace.updated':
      return { icon: Settings, tone: T.muted, kind: 'people', href: '/settings', text: <>Updated workspace details</> }
    case 'workspace.external_ai':
      return { icon: Sparkles, tone: T.muted, kind: 'people', href: '/settings#ai', text: <>Turned external AI <b>{d.enabled ? 'on' : 'off'}</b></> }
    case 'ai_key.saved':
      return { icon: KeyRound, tone: T.ok, kind: 'people', href: '/settings#ai', text: <>Added a workspace AI key ({String(d.provider)})</> }
    case 'ai_key.removed':
      return { icon: KeyRound, tone: T.muted, kind: 'people', href: '/settings#ai', text: <>Removed the workspace AI key</> }
    case 'member.invited':
      return { icon: UserPlus, tone: T.info, kind: 'people', href: '/settings#members', text: <>Invited {b(d.email)} as {String(d.role)}</> }
    case 'member.joined':
      return { icon: UserPlus, tone: T.ok, kind: 'people', href: '/settings#members', text: <>Joined the workspace as {b(d.role)}</> }
    case 'member.role_changed':
      return { icon: Users, tone: T.muted, kind: 'people', href: '/settings#members', text: <>Changed {d.name ? b(d.name) : 'a member'}&apos;s role to {b(d.role)}</> }
    case 'member.removed':
      return { icon: UserMinus, tone: T.bad, kind: 'people', text: <>Removed {d.name ? b(d.name) : 'a member'}</> }
    case 'member.left':
      return { icon: UserMinus, tone: T.muted, kind: 'people', text: <>Left the workspace</> }
    case 'area.created':
      return { icon: Tags, tone: T.brand, kind: 'people', href: '/settings#areas', text: <>Added product area {b(d.name ?? title)}</> }
    case 'area.updated':
      return { icon: Tags, tone: T.muted, kind: 'people', href: '/settings#areas', text: <>Edited product area {b(d.name ?? title)}</> }
    case 'sample.loaded':
      return { icon: Database, tone: T.brand, kind: 'people', text: <>Loaded a sample project</> }
    case 'sample.removed':
      return { icon: Trash2, tone: T.bad, kind: 'people', text: <>Removed sample data</> }
    case 'share.created':
      return { icon: Share2, tone: T.info, kind: 'people', href: '/settings#export', text: <>Shared {b(d.title ?? d.target ?? 'a record')} with a read-only link</> }
    case 'share.revoked':
      return { icon: Share2, tone: T.muted, kind: 'people', href: '/settings#export', text: <>Revoked a share link</> }
    case 'export.downloaded':
      return { icon: Download, tone: T.muted, kind: 'people', text: <>Exported {String(d.what ?? 'data')} as {String(d.format ?? 'a file').toUpperCase()}</> }
    default:
      break
  }
  // Deletions are logged by the database itself (any code path), with the title kept.
  if (e.action.endsWith('.deleted_row') || e.action.endsWith('.deleted')) {
    const what = DELETED[e.entity] ?? e.entity.replace(/_/g, ' ')
    return { icon: Trash2, tone: T.bad, kind: DELETED_KIND[e.entity] ?? 'memory', text: <>Deleted {what} {b(title)}</> }
  }
  return null
}

const ENTITY_LABEL = `coalesce(d.title, s.statement, x.title, l.title, b.title, doc.title, t.title, m.title, cy.name)`

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ kind?: string; who?: string; days?: string; page?: string }> }) {
  const sp = await searchParams
  const kind: Kind = (KINDS as readonly string[]).includes(sp.kind ?? '') ? (sp.kind as Kind) : 'all'
  const who = isUuid(sp.who ?? '') ? sp.who! : sp.who === 'productlore' ? 'productlore' : ''
  const days = ['7', '30', '90'].includes(sp.days ?? '') ? Number(sp.days) : 0
  const page = Math.max(1, Math.min(50, Number(sp.page) || 1))
  const tz = env().APP_TIMEZONE

  const { events, people } = await tenantTx('viewer', async (c) => {
    const events = await many<Ev>(
      c,
      `select a.id::text, a.action, a.entity, a.entity_id, a.data, a.created_at::text, a.actor_id, u.name as actor,
              ${ENTITY_LABEL} as label,
              (a.entity_id is null or coalesce(d.id, s.id, x.id, l.id, b.id, doc.id, t.id, m.id, cy.id) is not null) as live
       from audit_events a
       left join users u on u.id = a.actor_id
       left join decisions d on a.entity = 'decision' and d.id = a.entity_id
       left join assumptions s on a.entity = 'assumption' and s.id = a.entity_id
       left join experiments x on a.entity = 'experiment' and x.id = a.entity_id
       left join learnings l on a.entity = 'learning' and l.id = a.entity_id
       left join briefs b on a.entity = 'brief' and b.id = a.entity_id
       left join documents doc on a.entity = 'document' and doc.id = a.entity_id
       left join tasks t on a.entity = 'task' and t.id = a.entity_id
       left join meetings m on a.entity = 'meeting' and m.id = a.entity_id
       left join cycles cy on a.entity = 'cycle' and cy.id = a.entity_id
       where ($1::text = '' or ($1 = 'productlore' and a.actor_id is null) or a.actor_id::text = $1)
         and ($2::int = 0 or a.created_at > now() - make_interval(days => $2))
       order by a.created_at desc, a.id desc limit 1500`,
      [who, days],
    )
    const people = await many<{ id: string; name: string }>(c, `select u.id, u.name from memberships m join users u on u.id = m.user_id order by u.name`)
    return { events, people }
  })

  const described = events.map((e) => ({ e, v: describe(e) })).filter((r): r is { e: Ev; v: View } => r.v !== null)
  const counts = Object.fromEntries(KINDS.map((k) => [k, k === 'all' ? described.length : described.filter((r) => r.v.kind === k).length])) as Record<Kind, number>
  const filtered = described.filter((r) => kind === 'all' || r.v.kind === kind)
  const rows = filtered.slice(0, page * PAGE)
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz })
  const groups = new Map<string, typeof rows>()
  for (const r of rows) groups.set(dayOf(r.e.created_at), [...(groups.get(dayOf(r.e.created_at)) ?? []), r])
  const contributors = new Set(described.map((r) => r.e.actor_id).filter(Boolean)).size
  const q = (over: Record<string, string | number | null>) => {
    const p = new URLSearchParams()
    const base = { kind: kind === 'all' ? null : kind, who: who || null, days: days || null, ...over }
    for (const [k, v] of Object.entries(base)) if (v !== null && v !== '' && v !== 0) p.set(k, String(v))
    const s = p.toString()
    return s ? `/activity?${s}` : '/activity'
  }

  return (
    <>
      <PageHeader icon={Activity} title="Activity" description="The workspace's history: who did what and when, from decisions and tasks to syncs, AI drafts and settings. It is append-only, so nobody can edit or delete entries." />

      <form className="mb-4 flex flex-wrap items-center gap-2" action="/activity">
        {kind !== 'all' ? <input type="hidden" name="kind" value={kind} /> : null}
        <Select name="who" defaultValue={who} className="h-9 w-auto min-w-44" aria-label="Person">
          <option value="">Everyone</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value="productlore">Productlore (automatic)</option>
        </Select>
        <Select name="days" defaultValue={days ? String(days) : ''} className="h-9 w-auto" aria-label="Period">
          <option value="">All time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </Select>
        <button type="submit" className="h-9 cursor-pointer rounded-lg border bg-card px-3 text-sm shadow-xs transition hover:bg-accent">
          Apply
        </button>
        <span className="ml-auto text-xs text-muted-foreground">
          {described.length} events · {contributors} {contributors === 1 ? 'person' : 'people'}
        </span>
      </form>

      <nav className="mb-5 flex flex-wrap gap-x-5 gap-y-1 border-b" aria-label="Type">
        {KINDS.map((k) => (
          <Link key={k} href={q({ kind: k === 'all' ? null : k, page: null })} className={cn('-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2 text-sm transition', kind === k ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {KIND_LABEL[k]}
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">{counts[k]}</span>
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <EmptyState icon={Activity} title="No activity matches" description={who || days || kind !== 'all' ? 'Try another person, period or type.' : 'Connect a source or log a decision; every step shows up here.'} />
      ) : (
        <div className="flex flex-col gap-6">
          {[...groups.entries()].map(([day, list]) => (
            <section key={day}>
              <h2 className="sticky top-14 z-10 mb-2 bg-background/90 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur">{day}</h2>
              <Card>
                <CardContent className="p-0">
                  <ol>
                    {list.map(({ e, v }, idx) => {
                      const body = (
                        <div className="flex items-start gap-3 px-4 py-3">
                          <span className={cn('relative z-[1] grid size-7 shrink-0 place-items-center rounded-full', v.tone)}>
                            <v.icon className="size-3.5" />
                          </span>
                          <div className="min-w-0 flex-1 text-[13px] leading-relaxed [&_b]:font-medium [&_b]:text-foreground">
                            <p className="text-muted-foreground">
                              {e.actor ? <b>{e.actor} </b> : null}
                              {v.text}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              {e.actor ? (
                                <Avatar name={e.actor} userId={e.actor_id} size="xs" className="ring-0" />
                              ) : (
                                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                                  Productlore
                                </Badge>
                              )}
                              <time dateTime={e.created_at} title={new Date(e.created_at).toLocaleString('en-GB', { timeZone: tz })}>
                                {new Date(e.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })}
                              </time>
                              <span>·</span>
                              <span>{KIND_LABEL[v.kind]}</span>
                              {typeof e.data.source === 'string' ? <SourceIcon kind={e.data.source} /> : null}
                            </p>
                          </div>
                          {v.href && (e.live || !v.href.includes(e.entity_id ?? '\u0000')) ? <FileText className="mt-1 size-3.5 shrink-0 text-muted-foreground/60" /> : !e.live && e.entity_id ? <span className="mt-0.5 text-[10px] text-muted-foreground">deleted</span> : null}
                        </div>
                      )
                      return (
                        <li key={e.id} className={cn(idx < list.length - 1 && 'border-b')}>
                          {v.href && (e.live || !v.href.includes(e.entity_id ?? '\u0000')) ? (
                            <Link href={v.href} className="block transition hover:bg-accent/40">
                              {body}
                            </Link>
                          ) : (
                            body
                          )}
                        </li>
                      )
                    })}
                  </ol>
                </CardContent>
              </Card>
            </section>
          ))}
          {filtered.length > rows.length ? (
            <Link href={q({ page: page + 1 })} scroll={false} className="mx-auto rounded-lg border bg-card px-4 py-2 text-sm shadow-xs transition hover:bg-accent">
              Show older ({filtered.length - rows.length} more)
            </Link>
          ) : null}
        </div>
      )}
    </>
  )
}
