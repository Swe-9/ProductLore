import Link from 'next/link'
import { notFound } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { DriveFolderPicker, SlackChannelPicker } from '../../connect-client'
import { disconnectAction, syncNowAction } from '@/app/actions/assist'
import { AutoRefresh } from '@/components/auto-refresh'
import { SourceTypeBadge } from '@/components/claims'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, PageHeader } from '@/components/ui/misc'
import { hasRole, tenantOf, tenantTx } from '@/lib/auth/session'
import { many, maybeOne } from '@/lib/db'
import { type SlackChannel, listSlackChannels } from '@/lib/integrations/manage'
import { formatRelative } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

export default async function ConnectorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ connected?: string }> }) {
  const { id } = await params
  const { connected } = await searchParams
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({
    k: await maybeOne<{ id: string; kind: string; name: string; status: string; last_synced_at: string | null; last_error: string | null; config: Record<string, unknown> }>(
      c,
      `select id, kind, name, status, last_synced_at::text, last_error, config from connectors where id = $1`,
      [id],
    ),
    docs: await many<{ id: string; title: string; ingested_at: string }>(c, `select id, title, ingested_at::text from documents where connector_id = $1 order by ingested_at desc limit 8`, [id]),
    count: (await maybeOne<{ n: number }>(c, `select count(*)::int as n from documents where connector_id = $1`, [id]))?.n ?? 0,
    syncing: Boolean(await maybeOne(c, `select 1 from jobs where type = 'connector.sync' and status in ('queued', 'running') and payload->>'connectorId' = $1`, [id])),
    isAdmin: hasRole(ctx.role, 'admin'),
    tenant: tenantOf(ctx),
  }))
  const k = data.k
  if (!k) notFound()

  let channels: SlackChannel[] = []
  let channelError: string | null = null
  const isDemo = k.config.demo === true
  if (k.kind === 'slack' && data.isAdmin && !isDemo) {
    try {
      channels = await listSlackChannels(data.tenant, k.id)
    } catch (err) {
      channelError = (err as Error).message
    }
  }
  const folderNames = (k.config.folderNames ?? {}) as Record<string, string>
  const folders = ((k.config.folderIds ?? []) as string[]).map((fid) => ({ id: fid, name: folderNames[fid] ?? fid }))
  const channelIds = (k.config.channelIds ?? []) as string[]
  const channelNames = (k.config.channelNames ?? {}) as Record<string, string>

  return (
    <>
      {data.syncing ? <AutoRefresh intervalMs={3000} /> : null}
      <PageHeader
        title={k.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceTypeBadge type={k.kind} />
            {data.syncing ? <Badge variant="warning">syncing…</Badge> : k.status === 'error' ? <Badge variant="destructive">error</Badge> : <Badge variant="success">connected</Badge>}
            <span>
              {data.count} documents · {k.last_synced_at ? `last synced ${formatRelative(k.last_synced_at)}` : 'never synced'}
            </span>
          </span>
        }
        actions={
          data.isAdmin ? (
            <>
              <form action={syncNowAction}>
                <input type="hidden" name="connectorId" value={k.id} />
                <Button variant="outline" type="submit" disabled={data.syncing}>
                  <RefreshCw /> Sync now
                </Button>
              </form>
              <form action={disconnectAction}>
                <input type="hidden" name="connectorId" value={k.id} />
                <Button variant="ghost" className="text-destructive" type="submit">
                  Disconnect
                </Button>
              </form>
            </>
          ) : null
        }
      />
      {connected ? (
        <Alert variant="success" className="mb-6">
          Connected. {k.kind === 'slack' ? 'Choose the channels where decisions are discussed.' : k.kind === 'gdrive' ? 'Choose the folders with PRDs, RFCs and readouts.' : ''}
        </Alert>
      ) : null}
      {k.status === 'error' && k.last_error ? (
        <Alert variant="destructive" className="mb-6">
          Last sync failed: {k.last_error}
        </Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{k.kind === 'slack' ? 'Channels to sync' : k.kind === 'gdrive' ? 'Folders to sync' : 'Configuration'}</CardTitle>
          </CardHeader>
          <CardContent>
            {isDemo ? (
              <div className="flex flex-col gap-3 text-sm">
                <Alert variant="info">This is a demo connector. Its content was loaded with the sample project, so it never calls a real {k.kind === 'slack' ? 'Slack' : k.kind === 'gdrive' ? 'Google Drive' : 'Jira'} API.</Alert>
                <div className="flex flex-wrap gap-1.5">
                  {k.kind === 'slack'
                    ? channelIds.map((c) => <Badge key={c} variant="muted">#{channelNames[c] ?? c}</Badge>)
                    : k.kind === 'gdrive'
                      ? folders.map((f) => <Badge key={f.id} variant="muted">{f.name}</Badge>)
                      : <code className="rounded bg-muted px-2 py-1 text-xs">{String(k.config.jql ?? '')}</code>}
                </div>
              </div>
            ) : !data.isAdmin ? (
              <p className="text-sm text-muted-foreground">
                {k.kind === 'slack' ? channelIds.map((c) => `#${channelNames[c] ?? c}`).join(', ') || 'No channels selected.' : folders.map((f) => f.name).join(', ') || 'No folders selected.'}
              </p>
            ) : k.kind === 'slack' ? (
              channelError ? (
                <Alert variant="destructive">Could not list channels: {channelError}</Alert>
              ) : (
                <SlackChannelPicker connectorId={k.id} channels={channels} selected={channelIds} />
              )
            ) : k.kind === 'gdrive' ? (
              <DriveFolderPicker connectorId={k.id} current={folders} />
            ) : (
              <p className="text-sm text-muted-foreground">Edit Jira connectors in Settings.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recently ingested</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.docs.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet. Documents appear here after the first sync.</p> : null}
            {data.docs.map((d) => (
              <Link key={d.id} href={`/sources/${d.id}`} className="text-sm hover:text-primary">
                <span className="line-clamp-1">{d.title}</span>
                <span className="text-xs text-muted-foreground">{formatRelative(d.ingested_at)}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
