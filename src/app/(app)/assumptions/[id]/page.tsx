import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ExternalLink } from 'lucide-react'
import { AssumptionForm } from '../assumption-form'
import { resolveFlagAction, revalidateAssumptionAction } from '@/app/actions/workspace'
import { AssumptionStatusBadge } from '@/components/claims'
import { EvidencePanel } from '@/components/evidence'
import { ActionForm, SubmitButton } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Attachments } from '@/components/attachments'
import { Comments } from '@/components/comments'
import { listComments } from '@/lib/services/comments'
import { BlastRadius } from '@/components/blast-radius'
import { RecordActions } from '@/components/record-actions'
import { blastRadius } from '@/lib/services/blast-radius'
import { listAttachments } from '@/lib/queries'
import { Field, Input } from '@/components/ui/input'
import { PageHeader, Progress } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { getAssumption, linkedDecisionsForAssumption, listAreas, listDocuments, listEvidence, listFlags, listMembers } from '@/lib/queries'
import { daysUntil, effectiveConfidence } from '@/lib/services/assumptions'
import { formatDate, formatRelative, isoDateFromNow } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

const KIND_LABEL: Record<string, string> = { contradiction: 'Contradicting evidence', review_overdue: 'Review overdue', confidence_decayed: 'Confidence decayed' }

export default async function AssumptionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const { id } = await params
  const { edit } = await searchParams
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({
    a: await getAssumption(c, id),
    flags: await listFlags(c, { assumptionId: id }),
    decisions: await linkedDecisionsForAssumption(c, id),
    evidence: await listEvidence(c, 'assumption', id),
    comments: await listComments(c, 'assumption', id),
    me: ctx.user.id,
    blast: await blastRadius(c, 'assumption', id),
    attachments: await listAttachments(c, 'assumption', id),
    documents: await listDocuments(c, { limit: 200 }),
    members: await listMembers(c),
    areas: await listAreas(c),
    canEdit: hasRole(ctx.role, 'editor'),
    userId: ctx.user.id,
  }))
  const a = data.a
  if (!a) notFound()
  const eff = effectiveConfidence(a.confidence, a.last_validated_at)
  const due = daysUntil(a.review_date)
  const nextReview = isoDateFromNow(90)

  if (edit && data.canEdit) {
    return (
      <>
        <PageHeader title="Edit assumption" />
        <AssumptionForm assumption={a} members={data.members} areas={data.areas} currentUserId={data.userId} />
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={a.statement}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <AssumptionStatusBadge status={a.status} />
            <span>
              Owner {a.owner_name ?? '—'} · {a.area_name ?? 'No area'}
            </span>
          </span>
        }
        actions={
          data.canEdit ? (
            <>
              <RecordActions target="assumption" id={a.id} title={a.statement} canShare={data.canEdit} exportable={false} />
              <Button asChild variant="outline">
                <Link href={`/assumptions/${a.id}?edit=1`}>Edit</Link>
              </Button>
            </>
          ) : null
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Watcher flags</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {data.flags.length === 0 ? <p className="text-sm text-muted-foreground">No flags. New evidence that contradicts this assumption will appear here.</p> : null}
              {data.flags.map((f) => (
                <div key={f.id} className={f.status === 'open' ? 'rounded-lg border border-warning/50 bg-warning/5 p-4' : 'rounded-lg border border-dashed bg-muted/30 p-4'}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant={f.status === 'open' ? 'warning' : f.status === 'confirmed' ? 'destructive' : 'muted'}>{KIND_LABEL[f.kind] ?? f.kind}</Badge>
                      {f.confidence !== null && f.kind === 'contradiction' ? <span className="text-xs text-muted-foreground">{Math.round(f.confidence * 100)}% confidence</span> : null}
                    </div>
                    <span className="text-xs text-muted-foreground">{formatRelative(f.created_at)}</span>
                  </div>
                  {f.quote ? <blockquote className="mt-2 border-l-2 pl-3 text-sm italic">“{f.quote}”</blockquote> : null}
                  <p className="mt-2 text-sm text-muted-foreground">{f.explanation}</p>
                  {f.document_id ? (
                    <p className="mt-1 flex items-center gap-2 text-xs">
                      <Link href={`/sources/${f.document_id}`} className="text-primary hover:underline">
                        {f.document_title}
                      </Link>
                      {f.document_url ? (
                        <a href={f.document_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-0.5 text-muted-foreground">
                          original <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </p>
                  ) : null}
                  {f.status === 'open' && data.canEdit ? (
                    <form action={resolveFlagAction} className="mt-3 flex flex-wrap gap-2">
                      <input type="hidden" name="flagId" value={f.id} />
                      <Input name="note" placeholder="Resolution note (optional)" className="max-w-xs" />
                      {f.kind === 'contradiction' ? (
                        <Button size="sm" variant="destructive" type="submit" name="resolution" value="confirmed">
                          Confirm - assumption is invalid
                        </Button>
                      ) : null}
                      <Button size="sm" variant="outline" type="submit" name="resolution" value="dismissed">
                        Dismiss
                      </Button>
                    </form>
                  ) : f.status !== 'open' ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {f.status} by {f.resolver_name ?? '—'} {f.resolved_at ? formatRelative(f.resolved_at) : ''}
                      {f.resolution_note ? ` - ${f.resolution_note}` : ''}
                    </p>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>
          <EvidencePanel target="assumption" targetId={a.id} evidence={data.evidence} documents={data.documents} canEdit={data.canEdit} />
          {data.blast ? <BlastRadius r={data.blast} /> : null}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Files &amp; images <span className="rounded bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{data.attachments.length}</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Attachments target="assumption" targetId={id} items={data.attachments} canEdit={data.canEdit} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Discussion</CardTitle>
            </CardHeader>
            <CardContent>
              <Comments target="assumption" targetId={id} initial={data.comments} members={data.members} me={data.me} />
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Confidence decay</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <div>
                <div className="mb-1 flex justify-between">
                  <span>Effective</span>
                  <span className="font-semibold">{Math.round(eff * 100)}%</span>
                </div>
                <Progress value={eff} />
              </div>
              <p className="text-muted-foreground">
                Set to {Math.round(a.confidence * 100)}% when last validated {formatRelative(a.last_validated_at)}.
              </p>
              <p className={due < 0 ? 'text-destructive' : 'text-muted-foreground'}>
                Review {due < 0 ? `was due ${formatDate(a.review_date)} (${-due}d overdue)` : `due ${formatDate(a.review_date)} (in ${due}d)`}
              </p>
              {data.canEdit ? (
                <ActionForm action={revalidateAssumptionAction} className="flex flex-col gap-2 border-t pt-3">
                  <input type="hidden" name="id" value={a.id} />
                  <p className="font-medium">Revalidate</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Confidence %">
                      <Input name="confidence" type="number" min={0} max={100} defaultValue={Math.round(a.confidence * 100)} />
                    </Field>
                    <Field label="Next review">
                      <Input name="reviewDate" type="date" defaultValue={nextReview} />
                    </Field>
                  </div>
                  <Input name="note" placeholder="What did you check?" />
                  <SubmitButton size="sm" variant="outline">
                    Mark revalidated
                  </SubmitButton>
                </ActionForm>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Invalidation signals</CardTitle>
            </CardHeader>
            <CardContent>
              {a.invalidation_signals.length === 0 ? (
                <p className="text-sm text-muted-foreground">None. Add signals so the watcher knows what to look for.</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {a.invalidation_signals.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Decisions relying on this</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {data.decisions.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : null}
              {data.decisions.map((d) => (
                <Link key={d.id} href={`/decisions/${d.id}`} className="text-sm hover:text-primary">
                  {d.title} <span className="text-xs text-muted-foreground">· {formatDate(d.decided_at)}</span>
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  )
}
