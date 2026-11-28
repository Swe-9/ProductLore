import Link from 'next/link'
import { AlertTriangle, ArrowUpRight, GitBranch, Paperclip, Plus, Target } from 'lucide-react'
import { FilterBar } from '@/components/filter-bar'
import { ExportMenu } from '@/components/export-menu'
import { QuickLogInline } from '@/components/onboarding'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState, PageHeader } from '@/components/ui/misc'
import { Avatar, Tooltip } from '@/components/ui/overlay'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { listAreas, listDecisions } from '@/lib/queries'
import { cn, formatDate } from '@/lib/utils'

export const metadata = { title: 'Decision log' }

const STATUS: Record<string, { v: 'success' | 'info' | 'warning' | 'muted'; l: string }> = {
  decided: { v: 'success', l: 'Decided' },
  proposed: { v: 'info', l: 'Proposed' },
  revisit: { v: 'warning', l: 'Revisit' },
  superseded: { v: 'muted', l: 'Superseded' },
}

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<{ q?: string; area?: string }> }) {
  const { q, area } = await searchParams
  const { decisions, areas, canEdit, total } = await tenantTx('viewer', async (c, ctx) => ({
    decisions: await listDecisions(c, { q, areaId: area }),
    areas: await listAreas(c),
    canEdit: hasRole(ctx.role, 'editor'),
    total: (await c.query<{ n: number }>(`select count(*)::int as n from decisions`)).rows[0]!.n,
  }))
  // Group by month for a scannable, timeline-like log.
  const groups = new Map<string, typeof decisions>()
  for (const d of decisions) {
    const k = d.decided_at ? new Date(`${d.decided_at}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Undated'
    groups.set(k, [...(groups.get(k) ?? []), d])
  }
  let idx = 0
  return (
    <>
      <PageHeader
        icon={GitBranch}
        title="Decision log"
        description="Context, options, choice and rationale, linked to the assumptions and evidence behind each decision."
        actions={
          canEdit ? (
            <>
              <ExportMenu />
              <QuickLogInline label="Quick log" />
              <Button asChild>
                <Link href="/decisions/new">
                  <Plus /> New decision
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      {total > 0 ? (
        <FilterBar
          placeholder="Search decisions, rationale, context…"
          chips={areas.length ? [{ key: 'area', options: [{ value: '', label: 'All areas' }, ...areas.map((a) => ({ value: a.id, label: a.name }))] }] : undefined}
          right={<span className="text-xs text-muted-foreground">{decisions.length === total ? `${total} decisions` : `${decisions.length} of ${total}`}</span>}
        />
      ) : null}
      {decisions.length === 0 ? (
        <EmptyState
          icon={GitBranch}
          title={q || area ? 'No decisions match these filters' : 'No decisions logged yet'}
          description={q || area ? 'Try a different search or area.' : 'Capture the context, options, choice and rationale while they are fresh. Press D anywhere, or type /decision in Slack and paste the thread.'}
          action={q || area ? null : <QuickLogInline label="Log your first decision" />}
        />
      ) : (
        <div className="flex flex-col gap-6">
          {[...groups.entries()].map(([month, rows]) => (
            <section key={month}>
              <h2 className="sticky top-14 z-10 -mx-1 mb-2 bg-background/85 px-1 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur">{month}</h2>
              <div className="stagger flex flex-col gap-2">
                {rows.map((d) => {
                  const st = STATUS[d.status] ?? STATUS.decided!
                  return (
                    <Link
                      key={d.id}
                      href={`/decisions/${d.id}`}
                      style={{ '--i': idx++ } as React.CSSProperties}
                      className={cn('card-hover group flex items-start gap-4 rounded-xl border bg-card p-4 shadow-xs', d.at_risk_count > 0 && 'border-l-4 border-l-warning')}
                    >
                      <div className="hidden w-12 shrink-0 flex-col items-center rounded-lg border bg-muted/40 py-1.5 text-center sm:flex">
                        <span className="text-[10px] font-medium uppercase text-muted-foreground">{d.decided_at ? new Date(`${d.decided_at}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) : '—'}</span>
                        <span className="text-lg font-semibold leading-none tabular-nums">{d.decided_at ? Number(d.decided_at.slice(8, 10)) : ''}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium leading-snug group-hover:text-primary">{d.title}</p>
                          {d.status !== 'decided' ? (
                            <Badge variant={st.v} dot>
                              {st.l}
                            </Badge>
                          ) : null}
                        </div>
                        {d.choice ? <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{d.choice}</p> : null}
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                          {d.owner_name ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Avatar name={d.owner_name} size="xs" className="ring-0" />
                              {d.owner_name}
                            </span>
                          ) : null}
                          {d.area_name ? <Badge variant="muted">{d.area_name}</Badge> : null}
                          <Tooltip content="Linked assumptions">
                            <span className="inline-flex items-center gap-1">
                              <Target className="size-3.5" /> {d.assumption_count}
                            </span>
                          </Tooltip>
                          <Tooltip content="Evidence documents">
                            <span className="inline-flex items-center gap-1">
                              <Paperclip className="size-3.5" /> {d.evidence_count}
                            </span>
                          </Tooltip>
                          {d.at_risk_count > 0 ? (
                            <Badge variant="warning">
                              <AlertTriangle /> {d.at_risk_count} assumption{d.at_risk_count > 1 ? 's' : ''} at risk
                            </Badge>
                          ) : null}
                          <span className="hidden sm:inline">{formatDate(d.decided_at)}</span>
                        </div>
                      </div>
                      <ArrowUpRight className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100" />
                    </Link>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  )
}
