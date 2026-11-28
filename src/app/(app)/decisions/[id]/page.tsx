import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CheckCircle2, MessageCircleQuestion, Pencil } from 'lucide-react'
import { deleteDecisionAction } from '@/app/actions/workspace'
import { AssumptionStatusBadge } from '@/components/claims'
import { EvidencePanel } from '@/components/evidence'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Attachments } from '@/components/attachments'
import { Comments } from '@/components/comments'
import { listComments } from '@/lib/services/comments'
import { BlastRadius } from '@/components/blast-radius'
import { RecordActions } from '@/components/record-actions'
import { blastRadius } from '@/lib/services/blast-radius'
import { listTasks } from '@/lib/services/tasks'
import { listAttachments, listMembers } from '@/lib/queries'
import { PageHeader, Progress } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { getDecision, linkedAssumptionsForDecision, listDocuments, listEvidence } from '@/lib/queries'
import { effectiveConfidence } from '@/lib/services/assumptions'
import { formatDate } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

export default async function DecisionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({
    d: await getDecision(c, id),
    assumptions: await linkedAssumptionsForDecision(c, id),
    evidence: await listEvidence(c, 'decision', id),
    comments: await listComments(c, 'decision', id),
    me: ctx.user.id,
    members: (await listMembers(c)).map((m) => ({ id: m.id, name: m.name })),
    blast: await blastRadius(c, 'decision', id),
    tasks: await listTasks(c, { decisionId: id }),
    attachments: await listAttachments(c, 'decision', id),
    documents: await listDocuments(c, { limit: 200 }),
    canEdit: hasRole(ctx.role, 'editor'),
  }))
  const d = data.d
  if (!d) notFound()
  return (
    <>
      <PageHeader
        title={d.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={d.status === 'decided' ? 'success' : 'outline'}>{d.status}</Badge>
            <span>
              {d.owner_name ?? 'No owner'} · {formatDate(d.decided_at)}
            </span>
            {d.area_name ? <Badge variant="muted">{d.area_name}</Badge> : null}
          </span>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/ask?q=${encodeURIComponent(`Why did we decide to ${d.title.charAt(0).toLowerCase()}${d.title.slice(1)}?`)}`}>
                <MessageCircleQuestion /> Ask why
              </Link>
            </Button>
            {data.canEdit ? (
              <Button asChild>
                <Link href={`/decisions/${d.id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </Button>
            ) : null}
            <RecordActions target="decision" id={d.id} title={d.title} canShare={data.canEdit} />
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Context</CardTitle>
            </CardHeader>
            <CardContent className="whitespace-pre-wrap text-sm leading-relaxed">{d.context || '—'}</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Options considered</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2">
              {d.options.length === 0 ? <p className="text-sm text-muted-foreground">No options recorded.</p> : null}
              {d.options.map((o, i) => {
                const chosen = d.choice.toLowerCase().includes(o.title.toLowerCase().slice(0, 20))
                return (
                  <div key={i} className={chosen ? 'rounded-lg border-2 border-success/50 bg-success/5 p-3' : 'rounded-lg border p-3'}>
                    <p className="flex items-center gap-1.5 font-medium">
                      {chosen ? <CheckCircle2 className="size-4 text-success" /> : null}
                      {o.title}
                    </p>
                    {o.description ? <p className="mt-1 text-sm text-muted-foreground">{o.description}</p> : null}
                    {o.pros ? <p className="mt-2 text-xs"><span className="font-medium text-success">Pros:</span> {o.pros}</p> : null}
                    {o.cons ? <p className="text-xs"><span className="font-medium text-destructive">Cons:</span> {o.cons}</p> : null}
                  </div>
                )
              })}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Choice &amp; rationale</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm leading-relaxed">
              <p className="font-medium">{d.choice || '—'}</p>
              <p className="whitespace-pre-wrap text-muted-foreground">{d.rationale || '—'}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Discussion</CardTitle>
            </CardHeader>
            <CardContent>
              <Comments target="decision" targetId={id} initial={data.comments} members={data.members} me={data.me} />
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          {data.blast ? <BlastRadius r={data.blast} compact /> : null}
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Tasks</CardTitle>
              {data.canEdit ? (
                <Link href={`/tasks?decision=${d.id}&title=${encodeURIComponent(`Implement: ${d.title}`.slice(0, 190))}`} className="text-xs font-medium text-primary hover:underline">
                  + Create task
                </Link>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-1.5">
              {data.tasks.length === 0 ? <p className="text-sm text-muted-foreground">No tasks implement this decision yet.</p> : null}
              {data.tasks.map((t) => (
                <Link key={t.id} href={`/tasks?open=${t.id}`} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[13px] hover:bg-accent/40">
                  <span className={t.status === 'done' ? 'text-muted-foreground line-through' : ''}>{t.title}</span>
                  <span className="shrink-0 text-[11px] capitalize text-muted-foreground">{t.status.replace('_', ' ')}</span>
                </Link>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Files &amp; images <span className="rounded bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{data.attachments.length}</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Attachments target="decision" targetId={id} items={data.attachments} canEdit={data.canEdit} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Linked assumptions</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {data.assumptions.length === 0 ? <p className="text-sm text-muted-foreground">None linked.</p> : null}
              {data.assumptions.map((a) => {
                const eff = effectiveConfidence(a.confidence, a.last_validated_at)
                return (
                  <Link key={a.id} href={`/assumptions/${a.id}`} className="flex flex-col gap-1.5 rounded-lg border p-3 hover:bg-accent/40">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm">{a.statement}</p>
                      <AssumptionStatusBadge status={a.status} />
                    </div>
                    <Progress value={eff} />
                    <p className="text-xs text-muted-foreground">
                      {Math.round(eff * 100)}% effective confidence · review {formatDate(a.review_date)}
                      {a.open_flags > 0 ? ` · ${a.open_flags} open flag(s)` : ''}
                    </p>
                  </Link>
                )
              })}
            </CardContent>
          </Card>
          <EvidencePanel target="decision" targetId={d.id} evidence={data.evidence} documents={data.documents} canEdit={data.canEdit} />
          {data.canEdit ? (
            <form action={deleteDecisionAction} className="text-right">
              <input type="hidden" name="id" value={d.id} />
              <Button variant="ghost" size="sm" className="text-destructive" type="submit">
                Delete decision
              </Button>
            </form>
          ) : null}
        </div>
      </div>
    </>
  )
}
