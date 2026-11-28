import Link from 'next/link'
import { Plug, ShieldAlert, Upload, DatabaseIcon } from 'lucide-react'
import { SourceTypeBadge } from '@/components/claims'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { EmptyState, PageHeader, Table, Td, Th } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { env } from '@/lib/env'
import { listDocuments } from '@/lib/queries'
import { formatDate, formatRelative } from '@/lib/utils'

export const metadata = { title: 'Sources' }

export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string }> }) {
  const { q, type } = await searchParams
  const data = await tenantTx('viewer', async (c, ctx) => ({ docs: await listDocuments(c, { q, type }), canEdit: hasRole(ctx.role, 'editor') }))
  const threshold = env().QUARANTINE_RISK_THRESHOLD
  return (
    <>
      <PageHeader icon={DatabaseIcon}
        title="Sources"
        description="Everything Productlore knows comes from here: connected tools, uploads and meetings. All text is screened for prompt injection before it is indexed."
        actions={
          data.canEdit ? (
            <>
              <Button asChild variant="outline">
                <Link href="/sources/connect">
                  <Plug /> Connect Slack / Drive
                </Link>
              </Button>
              <Button asChild>
                <Link href="/sources/upload">
                  <Upload /> Add source
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      <form className="mb-4 flex flex-wrap gap-2">
        <Input name="q" defaultValue={q} placeholder="Search sources…" className="max-w-xs" />
        <Select name="type" defaultValue={type ?? ''} className="w-40">
          <option value="">All types</option>
          <option value="slack">Slack</option>
          <option value="gdrive">Google Drive</option>
          <option value="jira">Jira</option>
          <option value="upload">Upload</option>
        </Select>
        <Button variant="outline" type="submit">
          Filter
        </Button>
      </form>
      {data.docs.length === 0 ? (
        <EmptyState icon={DatabaseIcon}
          title={q || type ? 'No sources match these filters' : 'No sources yet'}
          description={q || type ? undefined : 'Connect the Slack channels and Drive folders where decisions are discussed. Productlore can only answer from what it has ingested.'}
          action={
            q || type || !data.canEdit ? null : (
              <Button asChild size="sm">
                <Link href="/sources/connect">Connect your first source</Link>
              </Button>
            )
          }
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Source</Th>
              <Th>Type</Th>
              <Th>Date</Th>
              <Th>Index</Th>
              <Th>Safety</Th>
            </tr>
          </thead>
          <tbody>
            {data.docs.map((d) => (
              <tr key={d.id} className="hover:bg-muted/30">
                <Td className="max-w-md">
                  <Link href={`/sources/${d.id}`} className="font-medium hover:text-primary">
                    {d.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {d.author ?? 'unknown author'} · {d.area_name ?? 'no area'} · ingested {formatRelative(d.ingested_at)}
                  </p>
                </Td>
                <Td>
                  <SourceTypeBadge type={d.source_type} />
                </Td>
                <Td className="whitespace-nowrap text-muted-foreground">{formatDate(d.source_created_at)}</Td>
                <Td>{d.status === 'processed' ? <Badge variant="muted">{d.chunk_count} chunks</Badge> : <Badge variant={d.status === 'failed' ? 'destructive' : 'warning'}>{d.status}</Badge>}</Td>
                <Td>
                  {d.risk_score >= threshold ? (
                    <Badge variant="destructive">
                      <ShieldAlert className="size-3" /> quarantined
                    </Badge>
                  ) : d.risk_score > 0 ? (
                    <Badge variant="warning">risk {Math.round(d.risk_score * 100)}%</Badge>
                  ) : (
                    <Badge variant="success">clean</Badge>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  )
}
