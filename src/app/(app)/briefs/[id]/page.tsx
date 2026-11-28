import Link from 'next/link'
import { notFound } from 'next/navigation'
import { BookOpen, FlaskConical, GitBranch } from 'lucide-react'
import { reviewBriefAction } from '@/app/actions/workspace'
import { AssumptionStatusBadge, ClaimList, ReviewStatusBadge } from '@/components/claims'
import { ReviewControls } from '@/components/review-controls'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, PageHeader, Progress } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { RecordActions } from '@/components/record-actions'
import { getBrief } from '@/lib/queries'
import type { BriefContent } from '@/lib/services/drafts'
import { formatDate, formatRelative } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

const ICON = { decision: GitBranch, learning: BookOpen, experiment: FlaskConical }
const HREF = { decision: '/decisions/', learning: '/library/', experiment: '/experiments/' }

export default async function BriefPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({ b: await getBrief(c, id), canEdit: hasRole(ctx.role, 'editor') }))
  const b = data.b
  if (!b) notFound()
  const content = b.content as unknown as BriefContent
  const summaryCitations = content.summary.reduce((a, c) => a + c.citations.length, 0)
  return (
    <>
      <PageHeader
        title={b.title}
        actions={b.status === 'published' ? <RecordActions target="brief" id={b.id} title={b.title} canShare={data.canEdit} exportable={false} /> : null}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <ReviewStatusBadge status={b.status} />
            <span>
              Generated {formatRelative(b.created_at)} by {b.provider} · {content.stats.decisions} decisions, {content.stats.experiments} experiments, {content.stats.learnings} learnings, {content.stats.documents} sources
            </span>
          </span>
        }
      />
      {b.status === 'draft' ? (
        <Alert variant="warning" className="mb-6">
          AI draft - review the cited points before publishing this brief for the team.
        </Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Key history</CardTitle>
            </CardHeader>
            <CardContent>{content.summary.length ? <ClaimList claims={content.summary} compact /> : <p className="text-sm text-muted-foreground">Not enough evidence to summarise this area yet.</p>}</CardContent>
          </Card>
          {content.themes.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Recurring themes &amp; standing assumptions</CardTitle>
              </CardHeader>
              <CardContent>
                <ClaimList claims={content.themes} startIndex={summaryCitations + 1} compact />
              </CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="relative ml-2 border-l">
                {content.timeline.map((t) => {
                  const Icon = ICON[t.type]
                  return (
                    <li key={`${t.type}-${t.id}`} className="mb-5 ml-5">
                      <span className="absolute -left-2.5 flex size-5 items-center justify-center rounded-full border bg-card">
                        <Icon className="size-3 text-muted-foreground" />
                      </span>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(t.date)} · {t.type}
                      </p>
                      <Link href={`${HREF[t.type]}${t.id}`} className="text-sm font-medium hover:text-primary">
                        {t.title}
                      </Link>
                      {t.detail ? <p className="text-sm text-muted-foreground">{t.detail}</p> : null}
                    </li>
                  )
                })}
              </ol>
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Review</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              {b.status !== 'draft' ? (
                <p className="text-muted-foreground">
                  {b.status === 'published' ? 'Published' : 'Rejected'} by {b.reviewer_name ?? '—'}
                  {b.review_note ? ` - “${b.review_note}”` : ''}
                </p>
              ) : data.canEdit ? (
                <ReviewControls id={b.id} status={b.status} action={reviewBriefAction} />
              ) : (
                <p className="text-muted-foreground">Awaiting editor review.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Assumptions in this area</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {content.assumptions.map((a) => (
                <Link key={a.id} href={`/assumptions/${a.id}`} className="flex flex-col gap-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm">{a.statement}</span>
                    <AssumptionStatusBadge status={a.status} />
                  </div>
                  <Progress value={a.effectiveConfidence} />
                </Link>
              ))}
            </CardContent>
          </Card>
          {content.openQuestions.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Open questions</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {content.openQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  )
}
