import { notFound } from 'next/navigation'
import { ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react'
import { reprocessDocumentAction } from '@/app/actions/workspace'
import { SourceTypeBadge } from '@/components/claims'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many } from '@/lib/db'
import { env } from '@/lib/env'
import { getDocument, listAttachments } from '@/lib/queries'
import { formatDate, formatRelative } from '@/lib/utils'
import { safeUrl } from '@/lib/citations/validate'
import { isUuid } from '@/lib/validation'

export default async function SourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({
    d: await getDocument(c, id),
    chunks: await many<{ id: string; ordinal: number; content: string; risk_score: number; risk_reasons: string[] }>(
      c,
      `select id, ordinal, content, risk_score, risk_reasons from chunks where document_id = $1 order by ordinal`,
      [id],
    ),
    canEdit: hasRole(ctx.role, 'editor'),
    images: (await listAttachments(c, 'document', id)).filter((a) => a.data_url),
  }))
  const d = data.d
  if (!d) notFound()
  const threshold = env().QUARANTINE_RISK_THRESHOLD
  const url = safeUrl(d.url)
  return (
    <>
      <PageHeader
        title={d.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceTypeBadge type={d.source_type} />
            <span>
              {d.author ?? 'unknown author'} · {formatDate(d.source_created_at)} · ingested {formatRelative(d.ingested_at)}
            </span>
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary hover:underline">
                Open original <ExternalLink className="size-3" />
              </a>
            ) : null}
          </span>
        }
        actions={
          data.canEdit ? (
            <form action={reprocessDocumentAction}>
              <input type="hidden" name="id" value={d.id} />
              <Button variant="outline" type="submit">
                <RefreshCw /> Re-process
              </Button>
            </form>
          ) : null
        }
      />
      {d.risk_score > 0 ? (
        <Alert variant={d.risk_score >= threshold ? 'destructive' : 'warning'} className="mb-6">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">
                {d.risk_score >= threshold ? 'Quarantined: possible prompt injection' : 'Contains instruction-like text'} (risk {Math.round(d.risk_score * 100)}%)
              </p>
              <p className="text-sm">
                Detected: {d.risk_reasons.join(', ')}.{' '}
                {d.risk_score >= threshold ? 'High-risk chunks are never sent to the model and cannot be cited.' : 'This content is fenced as untrusted data when sent to the model.'}
              </p>
            </div>
          </div>
        </Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Content</CardTitle>
          </CardHeader>
          <CardContent>
            {data.images.map((img) => (
              <figure key={img.id} className="mb-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.data_url!} alt={img.caption || img.file_name} className="max-h-[520px] rounded-lg border" />
                <figcaption className="mt-1 text-xs text-muted-foreground">{img.caption || img.file_name}</figcaption>
              </figure>
            ))}
            <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{d.content}</pre>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Index ({data.chunks.length} chunks)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {d.error ? <Alert variant="destructive">{d.error}</Alert> : null}
            {data.chunks.map((ch) => (
              <div key={ch.id} className="rounded-md border p-2 text-xs">
                <div className="mb-1 flex items-center justify-between">
                  <span className="font-mono text-muted-foreground">#{ch.ordinal}</span>
                  {ch.risk_score >= threshold ? <Badge variant="destructive">quarantined</Badge> : ch.risk_score > 0 ? <Badge variant="warning">risk {Math.round(ch.risk_score * 100)}%</Badge> : null}
                </div>
                <p className="line-clamp-4 text-muted-foreground">{ch.content}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
