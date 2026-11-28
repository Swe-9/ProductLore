import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { reviewLearningAction, updateLearningAction } from '@/app/actions/workspace'
import { ClaimList, ReviewStatusBadge } from '@/components/claims'
import { ActionForm, SubmitButton } from '@/components/form'
import { ReviewControls } from '@/components/review-controls'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Textarea } from '@/components/ui/input'
import { Alert, PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { RecordActions } from '@/components/record-actions'
import type { ValidatedClaim } from '@/lib/citations/validate'
import { getLearning } from '@/lib/queries'
import type { RetroBody } from '@/lib/services/drafts'
import { formatDate, formatRelative } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

function fmt(v: number | null, unit: string) {
  if (v === null) return '—'
  return unit === '%' ? `${v}%` : unit ? `${v} ${unit}` : String(v)
}

export default async function LearningPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({ l: await getLearning(c, id), canEdit: hasRole(ctx.role, 'editor') }))
  const l = data.l
  if (!l) notFound()
  const body = l.body as Partial<RetroBody>
  const order = [body.outcome, body.whatWorked, body.whatDidNot, body.learnings].map((s) => s ?? [])
  const offsets = order.map((_, i) => 1 + order.slice(0, i).flat().reduce((a, c) => a + c.citations.length, 0))
  const section = (title: string, claims: ValidatedClaim[] | undefined, idx: number) => {
    if (!claims || claims.length === 0) return null
    const start = offsets[idx]!
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent>
          <ClaimList claims={claims} startIndex={start} compact />
        </CardContent>
      </Card>
    )
  }
  return (
    <>
      <PageHeader
        title={l.title}
        actions={l.status === 'published' ? <RecordActions target="learning" id={l.id} title={l.title} canShare={data.canEdit} exportable={false} /> : null}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <ReviewStatusBadge status={l.status} />
            {l.area_name ? <Badge variant="muted">{l.area_name}</Badge> : null}
            {l.experiment_id ? (
              <Link href={`/experiments/${l.experiment_id}`} className="hover:underline">
                {l.experiment_title}
              </Link>
            ) : null}
            <span>· drafted {formatRelative(l.created_at)} by {l.provider ?? 'human'}</span>
          </span>
        }
      />
      {l.status === 'draft' ? (
        <Alert variant="warning" className="mb-6">
          This is an AI draft. It is <strong>not</strong> in the knowledge base and cannot be cited until a human editor reviews and approves it. Check every claim against its citation.
        </Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">{l.summary}</CardContent>
          </Card>
          {body.metrics && body.metrics.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Predicted vs actual</CardTitle>
              </CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="pb-2 font-medium">Metric</th>
                      <th className="pb-2 font-medium">Predicted</th>
                      <th className="pb-2 font-medium">Actual</th>
                      <th className="pb-2 font-medium">Δ</th>
                      <th className="pb-2 font-medium">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {body.metrics.map((m) => (
                      <tr key={m.id} className="border-t">
                        <td className="py-2">{m.name}</td>
                        <td className="py-2">{fmt(m.predicted, m.unit)}</td>
                        <td className="py-2 font-medium">{fmt(m.actual, m.unit)}</td>
                        <td className="py-2 text-muted-foreground">{m.delta === null ? '—' : `${m.delta > 0 ? '+' : ''}${fmt(m.delta, m.unit)}`}</td>
                        <td className="py-2">{m.met === null ? <Badge variant="muted">pending</Badge> : m.met ? <Badge variant="success">met</Badge> : <Badge variant="destructive">missed</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ) : null}
          {section('Outcome', body.outcome, 0)}
          {section('What worked', body.whatWorked, 1)}
          {section("What didn't", body.whatDidNot, 2)}
          {section('Learnings', body.learnings, 3)}
          {body.suggestions && body.suggestions.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Suggested next steps</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {body.suggestions.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4" /> Human review
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              {l.status !== 'draft' ? (
                <p className="text-muted-foreground">
                  {l.status === 'published' ? 'Approved' : 'Rejected'} by {l.reviewer_name ?? '—'} on {formatDate(l.reviewed_at)}
                  {l.review_note ? ` - “${l.review_note}”` : ''}
                </p>
              ) : null}
              {typeof body.droppedClaims === 'number' && body.droppedClaims > 0 ? (
                <p className="text-xs text-muted-foreground">{body.droppedClaims} model claim(s) were removed automatically because their citations could not be verified.</p>
              ) : null}
              {data.canEdit ? <ReviewControls id={l.id} status={l.status} action={reviewLearningAction} allowUnpublish /> : <p className="text-muted-foreground">Editors can review drafts.</p>}
            </CardContent>
          </Card>
          {data.canEdit && l.status === 'draft' ? (
            <Card>
              <CardHeader>
                <CardTitle>Edit draft</CardTitle>
              </CardHeader>
              <CardContent>
                <ActionForm action={updateLearningAction} className="flex flex-col gap-3">
                  <input type="hidden" name="id" value={l.id} />
                  <Field label="Title">
                    <Input name="title" defaultValue={l.title} required minLength={3} maxLength={200} />
                  </Field>
                  <Field label="Summary">
                    <Textarea name="summary" defaultValue={l.summary} rows={4} />
                  </Field>
                  <SubmitButton size="sm" variant="outline">
                    Save draft
                  </SubmitButton>
                </ActionForm>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  )
}
