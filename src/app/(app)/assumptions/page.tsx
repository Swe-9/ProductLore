import Link from 'next/link'
import { AlertTriangle, Plus, Radar, Target } from 'lucide-react'
import { WatchNowButton } from './watch-button'
import { AssumptionStatusBadge } from '@/components/claims'
import { FilterBar } from '@/components/filter-bar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState, PageHeader, Ring } from '@/components/ui/misc'
import { Avatar, Tooltip } from '@/components/ui/overlay'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many, maybeOne } from '@/lib/db'
import { listAssumptions } from '@/lib/queries'
import { daysUntil, effectiveConfidence } from '@/lib/services/assumptions'
import { cn, formatDate, formatRelative } from '@/lib/utils'

export const metadata = { title: 'Assumptions' }

export default async function AssumptionsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const { status, q } = await searchParams
  const data = await tenantTx('viewer', async (c, ctx) => ({
    rows: await listAssumptions(c, { status }),
    canEdit: hasRole(ctx.role, 'editor'),
    watch: await maybeOne<{ last_run_at: string | null }>(c, `select last_run_at::text from watch_state`),
    halfLife: (await maybeOne<{ h: number | null }>(c, `select (settings->>'assumptionHalfLifeDays')::int as h from workspaces`))?.h ?? 90,
    counts: Object.fromEntries((await many<{ status: string; n: number }>(c, `select status, count(*)::int as n from assumptions group by status`)).map((r) => [r.status, r.n])) as Record<string, number>,
  }))
  const needle = (q ?? '').toLowerCase()
  const rows = needle ? data.rows.filter((a) => a.statement.toLowerCase().includes(needle) || a.invalidation_signals.some((s) => s.toLowerCase().includes(needle))) : data.rows
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0)
  const now = new Date()
  return (
    <>
      <PageHeader
        icon={Target}
        title="Assumptions"
        description={
          <>
            Confidence decays with a {data.halfLife}-day half-life. The watcher checks new evidence against live assumptions and notifies owners
            {data.watch?.last_run_at ? (
              <>
                {' '}
                · <span className="inline-flex items-center gap-1"><Radar className="size-3.5" /> last scan {formatRelative(data.watch.last_run_at)}</span>
              </>
            ) : null}
            .
          </>
        }
        actions={
          data.canEdit ? (
            <>
              <WatchNowButton />
              <Button asChild>
                <Link href="/assumptions/new">
                  <Plus /> New assumption
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      {total > 0 ? (
        <FilterBar
          placeholder="Search assumptions and signals…"
          chips={[
            {
              key: 'status',
              options: [
                { value: '', label: 'All', count: total },
                { value: 'at_risk', label: 'At risk', count: data.counts.at_risk ?? 0 },
                { value: 'active', label: 'Active', count: data.counts.active ?? 0 },
                { value: 'validated', label: 'Validated', count: data.counts.validated ?? 0 },
                { value: 'invalidated', label: 'Invalidated', count: data.counts.invalidated ?? 0 },
              ],
            },
          ]}
        />
      ) : null}
      {rows.length === 0 ? (
        <EmptyState
          icon={Target}
          title={status || q ? 'No assumptions match' : 'No assumptions yet'}
          description={status || q ? 'Try another filter.' : 'Record the beliefs your decisions depend on, with invalidation signals. The watcher flags new evidence that contradicts them and notifies the owner.'}
          action={
            !status && !q && data.canEdit ? (
              <Button asChild size="sm">
                <Link href="/assumptions/new">Add your first assumption</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="stagger grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((a, i) => {
            const eff = effectiveConfidence(a.confidence, a.last_validated_at, now, data.halfLife)
            const due = daysUntil(a.review_date, now)
            const decay = Math.max(0, a.confidence - eff)
            return (
              <Link key={a.id} href={`/assumptions/${a.id}`} style={{ '--i': i } as React.CSSProperties}>
                <Card className={cn('card-hover flex h-full flex-col gap-3 p-4', a.status === 'at_risk' && 'border-warning/50 bg-warning/[0.04]', a.status === 'invalidated' && 'border-dashed bg-muted/40')}>
                  <div className="flex items-start gap-3.5">
                    <Tooltip content={`Effective ${Math.round(eff * 100)}% (set ${Math.round(a.confidence * 100)}%, decayed ${Math.round(decay * 100)} pts)`}>
                      <span>
                        <Ring value={eff} size={48} stroke={4.5} />
                      </span>
                    </Tooltip>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug">{a.statement}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <AssumptionStatusBadge status={a.status} />
                        {a.open_flags > 0 ? (
                          <Badge variant="warning">
                            <AlertTriangle /> {a.open_flags} flag{a.open_flags > 1 ? 's' : ''}
                          </Badge>
                        ) : null}
                        {a.area_name ? <Badge variant="muted">{a.area_name}</Badge> : null}
                      </div>
                    </div>
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      {a.owner_name ? <Avatar name={a.owner_name} size="xs" className="ring-0" /> : null}
                      {a.owner_name ?? 'No owner'}
                    </span>
                    <span className="flex items-center gap-3">
                      <span>{a.decision_count} decision{a.decision_count === 1 ? '' : 's'}</span>
                      <span>{a.invalidation_signals.length} signal{a.invalidation_signals.length === 1 ? '' : 's'}</span>
                      <Tooltip content={`Review date ${formatDate(a.review_date)}`}>
                        <span className={cn('font-medium', due < 0 ? 'text-destructive' : due <= 14 ? 'text-warning-foreground' : '')}>{due < 0 ? `${-due}d overdue` : due === 0 ? 'due today' : `review in ${due}d`}</span>
                      </Tooltip>
                    </span>
                  </div>
                </Card>
              </Link>
            )
          })}
        </div>
      )}
    </>
  )
}
