import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CheckCircle2, Eye, GitBranch, Lock, Quote, Target } from 'lucide-react'
import { ProjectTimeline } from '@/components/timeline'
import { Logo } from '@/components/sidebar'
import { many, maybeOne, withWorker } from '@/lib/db'
import { resolveShare } from '@/lib/services/shares'
import { loadTimeline } from '@/lib/timeline'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Shared from Productlore', robots: { index: false, follow: false } }

interface Claim {
  text: string
  citations?: { title: string; quote: string }[]
}

function fmt(d: string | null) {
  return d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'Undated'
}

/**
 * Public, read-only view of exactly one shared record. Data is read with the
 * worker role scoped to that one workspace (RLS still applies), and only a
 * fixed set of fields is rendered: no member emails, no other records.
 */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const s = await resolveShare(token)
  if (!s) notFound()
  const body = await withWorker(s.workspace_id, async (c) => {
    if (s.target === 'decision') {
      const d = await maybeOne<{ title: string; status: string; decided_at: string | null; owner: string | null; area: string | null; context: string; options: { title: string; description?: string; pros?: string; cons?: string }[]; choice: string; rationale: string }>(
        c,
        `select d.title, d.status, d.decided_at::text, u.name as owner, a.name as area, d.context, d.options, d.choice, d.rationale
         from decisions d left join users u on u.id = d.owner_id left join product_areas a on a.id = d.area_id where d.id = $1`,
        [s.target_id],
      )
      const assumptions = await many<{ statement: string; status: string; confidence: number }>(c, `select a.statement, a.status, a.confidence from decision_assumptions da join assumptions a on a.id = da.assumption_id where da.decision_id = $1`, [s.target_id])
      return d ? { kind: 'decision' as const, d, assumptions } : null
    }
    if (s.target === 'assumption') {
      const a = await maybeOne<{ statement: string; status: string; confidence: number; review_date: string; signals: string[]; owner: string | null }>(
        c,
        `select s.statement, s.status, s.confidence, s.review_date::text, s.invalidation_signals as signals, u.name as owner from assumptions s left join users u on u.id = s.owner_id where s.id = $1`,
        [s.target_id],
      )
      return a ? { kind: 'assumption' as const, a } : null
    }
    if (s.target === 'brief') {
      const b = await maybeOne<{ title: string; content: { summary: Claim[]; themes: Claim[]; openQuestions: string[] }; published_at: string }>(c, `select title, content, published_at::text from briefs where id = $1 and status = 'published'`, [s.target_id])
      return b ? { kind: 'brief' as const, b } : null
    }
    if (s.target === 'learning') {
      const l = await maybeOne<{ title: string; summary: string; body: { outcome?: Claim[]; learnings?: Claim[]; metrics?: { name: string; predicted: number; actual: number | null; unit: string; met: boolean | null }[] }; published_at: string }>(
        c,
        `select title, summary, body, published_at::text from learnings where id = $1 and status = 'published'`,
        [s.target_id],
      )
      return l ? { kind: 'learning' as const, l } : null
    }
    return { kind: 'timeline' as const, t: await loadTimeline(c) }
  })
  if (!body) notFound()

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card/60">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <Logo />
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground">
            <Eye className="size-3.5" /> Read-only · shared from {s.workspace}
          </span>
        </div>
      </header>
      <main className={body.kind === 'timeline' ? 'mx-auto max-w-[1400px] px-6 py-10' : 'mx-auto max-w-3xl px-6 py-10'}>
        {body.kind === 'decision' ? (
          <article className="flex flex-col gap-6">
            <div>
              <p className="flex items-center gap-2 text-sm font-medium text-primary">
                <GitBranch className="size-4" /> Decision · {body.d.status}
              </p>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight">{body.d.title}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {fmt(body.d.decided_at)}
                {body.d.owner ? ` · ${body.d.owner}` : ''}
                {body.d.area ? ` · ${body.d.area}` : ''}
              </p>
            </div>
            {body.d.context ? <Section title="Context">{body.d.context}</Section> : null}
            {body.d.options.length ? (
              <Section title="Options considered">
                <div className="grid gap-3 sm:grid-cols-2">
                  {body.d.options.map((o) => (
                    <div key={o.title} className="rounded-xl border p-3">
                      <p className="font-medium">{o.title}</p>
                      {o.description ? <p className="mt-1 text-sm text-muted-foreground">{o.description}</p> : null}
                      {o.pros ? <p className="mt-2 text-xs"><b className="text-success">Pros:</b> {o.pros}</p> : null}
                      {o.cons ? <p className="text-xs"><b className="text-destructive">Cons:</b> {o.cons}</p> : null}
                    </div>
                  ))}
                </div>
              </Section>
            ) : null}
            {body.d.choice ? (
              <div className="rounded-xl border-l-4 border-l-primary bg-primary/[0.04] p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-primary">What we chose</p>
                <p className="mt-1 text-[15px]">{body.d.choice}</p>
              </div>
            ) : null}
            {body.d.rationale ? <Section title="Why">{body.d.rationale}</Section> : null}
            {body.assumptions.length ? (
              <Section title="This decision rests on">
                <ul className="flex flex-col gap-2">
                  {body.assumptions.map((a) => (
                    <li key={a.statement} className="flex items-start gap-2 rounded-lg border p-2.5 text-sm">
                      <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="flex-1">{a.statement}</span>
                      <span className="shrink-0 text-xs capitalize text-muted-foreground">{a.status.replace('_', ' ')} · {Math.round(a.confidence * 100)}%</span>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </article>
        ) : body.kind === 'assumption' ? (
          <article className="flex flex-col gap-5">
            <p className="flex items-center gap-2 text-sm font-medium text-primary">
              <Target className="size-4" /> Assumption · <span className="capitalize">{body.a.status.replace('_', ' ')}</span>
            </p>
            <h1 className="text-3xl font-semibold tracking-tight">{body.a.statement}</h1>
            <p className="text-sm text-muted-foreground">
              Confidence {Math.round(body.a.confidence * 100)}% · review by {fmt(body.a.review_date)}
              {body.a.owner ? ` · owner ${body.a.owner}` : ''}
            </p>
            {body.a.signals.length ? (
              <Section title="We'd know this is wrong if">
                <ul className="list-disc pl-5 text-sm">
                  {body.a.signals.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </article>
        ) : body.kind === 'brief' ? (
          <article className="flex flex-col gap-6">
            <p className="flex items-center gap-2 text-sm font-medium text-primary">
              <CheckCircle2 className="size-4" /> Context brief · human-approved {fmt(body.b.published_at)}
            </p>
            <h1 className="text-3xl font-semibold tracking-tight">{body.b.title}</h1>
            <Claims title="Summary" claims={body.b.content.summary} />
            <Claims title="Recurring themes" claims={body.b.content.themes} />
            {body.b.content.openQuestions?.length ? (
              <Section title="Open questions">
                <ul className="list-disc pl-5 text-sm">
                  {body.b.content.openQuestions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </article>
        ) : body.kind === 'learning' ? (
          <article className="flex flex-col gap-6">
            <p className="flex items-center gap-2 text-sm font-medium text-primary">
              <CheckCircle2 className="size-4" /> Learning · human-approved {fmt(body.l.published_at)}
            </p>
            <h1 className="text-3xl font-semibold tracking-tight">{body.l.title}</h1>
            {body.l.summary ? <p className="text-[15px] text-muted-foreground">{body.l.summary}</p> : null}
            {body.l.body.metrics?.length ? (
              <Section title="Predicted vs actual">
                <div className="overflow-hidden rounded-xl border">
                  <table className="w-full text-sm">
                    <tbody className="divide-y">
                      {body.l.body.metrics.map((m) => (
                        <tr key={m.name}>
                          <td className="px-3 py-2">{m.name}</td>
                          <td className="px-3 py-2 text-muted-foreground">predicted {m.predicted}{m.unit === '%' ? '%' : ` ${m.unit}`}</td>
                          <td className="px-3 py-2 font-medium">{m.actual === null ? '—' : `${m.actual}${m.unit === '%' ? '%' : ` ${m.unit}`}`}</td>
                          <td className="px-3 py-2 text-xs">{m.met === null ? '' : m.met ? <span className="text-success">met</span> : <span className="text-destructive">missed</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            ) : null}
            <Claims title="Outcome" claims={body.l.body.outcome ?? []} />
            <Claims title="Learnings" claims={body.l.body.learnings ?? []} />
          </article>
        ) : (
          <article className="flex flex-col gap-5">
            <h1 className="text-3xl font-semibold tracking-tight">{s.workspace}: project timeline</h1>
            <ProjectTimeline lanes={body.t.lanes} from={body.t.from} to={body.t.to} today={body.t.today} />
          </article>
        )}
        <footer className="mt-12 flex items-center justify-between border-t pt-5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5" /> Only this page is shared. The rest of the workspace stays private.
          </span>
          <Link href="/login" className="hover:text-foreground">
            Made with Productlore
          </Link>
        </footer>
      </main>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
      <div className="whitespace-pre-wrap text-[15px] leading-relaxed">{children}</div>
    </section>
  )
}

function Claims({ title, claims }: { title: string; claims: Claim[] }) {
  if (!claims.length) return null
  return (
    <Section title={title}>
      <ul className="flex flex-col gap-3 whitespace-normal">
        {claims.map((c, i) => (
          <li key={i} className="text-[15px]">
            {c.text}
            {c.citations?.[0] ? (
              <span className="mt-1 flex gap-1.5 text-xs text-muted-foreground">
                <Quote className="mt-0.5 size-3 shrink-0" /> “{c.citations[0].quote}” · {c.citations[0].title}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  )
}
