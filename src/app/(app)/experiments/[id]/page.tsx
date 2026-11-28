import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Sparkles } from 'lucide-react'
import { ExperimentForm } from '../experiment-form'
import { draftRetroAction } from '@/app/actions/workspace'
import { ReviewStatusBadge } from '@/components/claims'
import { MetricsTable } from '@/components/metrics'
import { AutoRefresh } from '@/components/auto-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Attachments } from '@/components/attachments'
import { listAttachments } from '@/lib/queries'
import { PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { getExperiment, listAreas, listDecisions, listLearningsForExperiment, listMembers, listMetrics, pendingJobs } from '@/lib/queries'
import { formatDate, formatRelative } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

export default async function ExperimentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const { id } = await params
  const { edit } = await searchParams
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({
    e: await getExperiment(c, id),
    metrics: await listMetrics(c, id),
    attachments: await listAttachments(c, 'experiment', id),
    learnings: await listLearningsForExperiment(c, id),
    jobs: (await pendingJobs(c, ['retro.draft'])).filter((j) => j.payload.experimentId === id),
    canEdit: hasRole(ctx.role, 'editor'),
    members: await listMembers(c),
    areas: await listAreas(c),
    decisions: await listDecisions(c),
    userId: ctx.user.id,
  }))
  const e = data.e
  if (!e) notFound()
  if (edit && data.canEdit) {
    return (
      <>
        <PageHeader title="Edit experiment" />
        <ExperimentForm experiment={e} metrics={data.metrics} members={data.members} areas={data.areas} decisions={data.decisions} currentUserId={data.userId} />
      </>
    )
  }
  const drafting = data.jobs.length > 0
  return (
    <>
      {drafting ? <AutoRefresh /> : null}
      <PageHeader
        title={e.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="capitalize">
              {e.kind}
            </Badge>
            <Badge variant={e.status === 'completed' ? 'success' : 'secondary'} className="capitalize">
              {e.status}
            </Badge>
            <span>
              {e.owner_name ?? '—'} · {formatDate(e.start_date)} → {formatDate(e.end_date)}
            </span>
          </span>
        }
        actions={
          data.canEdit ? (
            <>
              <Button asChild variant="outline">
                <Link href={`/experiments/${e.id}?edit=1`}>Edit</Link>
              </Button>
              <form action={draftRetroAction}>
                <input type="hidden" name="experimentId" value={e.id} />
                <Button type="submit" disabled={drafting}>
                  <Sparkles /> {drafting ? 'Drafting retro…' : 'Draft retro with AI'}
                </Button>
              </form>
            </>
          ) : null
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Hypothesis</CardTitle>
            </CardHeader>
            <CardContent className="text-sm leading-relaxed">{e.hypothesis || '—'}</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Predicted vs actual</CardTitle>
            </CardHeader>
            <CardContent>
              <MetricsTable metrics={data.metrics} />
            </CardContent>
          </Card>
          {e.notes ? (
            <Card>
              <CardHeader>
                <CardTitle>Notes</CardTitle>
              </CardHeader>
              <CardContent className="whitespace-pre-wrap text-sm leading-relaxed">{e.notes}</CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Files &amp; images <span className="rounded bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{data.attachments.length}</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Attachments target="experiment" targetId={id} items={data.attachments} canEdit={data.canEdit} />
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Retros</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {data.learnings.length === 0 ? <p className="text-sm text-muted-foreground">No retro yet. Draft one with AI; it will wait for human review before being published.</p> : null}
              {data.learnings.map((l) => (
                <Link key={l.id} href={`/library/${l.id}`} className="flex flex-col gap-1 rounded-lg border p-3 hover:bg-accent/40">
                  <ReviewStatusBadge status={l.status} />
                  <span className="text-sm font-medium">{l.title}</span>
                  <span className="text-xs text-muted-foreground">Drafted {formatRelative(l.created_at)}</span>
                </Link>
              ))}
            </CardContent>
          </Card>
          {e.decision_id ? (
            <Card>
              <CardHeader>
                <CardTitle>Related decision</CardTitle>
              </CardHeader>
              <CardContent>
                <Link href={`/decisions/${e.decision_id}`} className="text-sm hover:text-primary">
                  {e.decision_title}
                </Link>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  )
}
