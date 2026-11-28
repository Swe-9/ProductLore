import Link from 'next/link'
import { CheckCircle2, ExternalLink, FileUp, Hash, HardDrive, TicketCheck, PlugIcon } from 'lucide-react'
import { SlackTokenForm } from '../connect-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many, maybeOne } from '@/lib/db'
import { env } from '@/lib/env'
import { googleEnabled, googleRedirectUri, slackOAuthEnabled } from '@/lib/integrations/manage'
import { formatRelative } from '@/lib/utils'

export const metadata = { title: 'Connect a source' }

const ERRORS: Record<string, string> = {
  admin: 'Only workspace admins can connect sources.',
  demo: 'Connecting real Slack or Google accounts is turned off for the shared demo account. Create your own workspace to try it.',
  'google-not-configured': 'Google Drive is not configured on this server yet (see setup below).',
  'slack-oauth-not-configured': '"Add to Slack" needs SLACK_CLIENT_ID / SLACK_CLIENT_SECRET and an https APP_URL. Use the bot-token option instead.',
  'invalid-state': 'The sign-in link expired or was already used. Please try again.',
  'google-denied': 'Google access was not granted.',
  'slack-denied': 'Slack installation was cancelled.',
  'missing-code': 'The provider did not return an authorisation code.',
}

interface ConnectorRow {
  id: string
  kind: string
  name: string
  status: string
  last_synced_at: string | null
  last_error: string | null
  config: Record<string, unknown>
  docs: number
}

function ConnectorList({ rows }: { rows: ConnectorRow[] }) {
  return (
    <div className="flex flex-col gap-2">
      {rows.map((k) => (
        <Link key={k.id} href={`/sources/connectors/${k.id}`} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm hover:bg-accent/40">
          <span className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0 text-success" />
            <span className="truncate font-medium">{k.name}</span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {k.status === 'error' ? <Badge variant="destructive">sync error</Badge> : k.last_synced_at ? `${k.docs} docs · synced ${formatRelative(k.last_synced_at)}` : 'not synced yet'}
          </span>
        </Link>
      ))}
    </div>
  )
}

export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  const e = env()
  const data = await tenantTx('viewer', async (c, ctx) => ({
    isAdmin: hasRole(ctx.role, 'admin'),
    connectors: await many<ConnectorRow>(
      c,
      `select k.id, k.kind, k.name, k.status, k.last_synced_at::text, k.last_error, k.config,
              (select count(*)::int from documents d where d.connector_id = k.id) as docs
       from connectors k order by k.created_at`,
    ),
    slack: await maybeOne<{ team_name: string }>(c, `select team_name from slack_installations`),
  }))
  const slackConnectors = data.connectors.filter((k) => k.kind === 'slack')
  const driveConnectors = data.connectors.filter((k) => k.kind === 'gdrive')
  const slashMode = e.SLACK_APP_TOKEN ? 'Socket Mode (worker)' : e.SLACK_SIGNING_SECRET ? 'HTTP (/api/slack/commands)' : null

  return (
    <>
      <PageHeader icon={PlugIcon} title="Connect a source" description="Productlore answers “why did we…?” from the places your team already discusses decisions. Connect at least one source to get started." />
      {error ? (
        <Alert variant="destructive" className="mb-6">
          {ERRORS[error] ?? error}
        </Alert>
      ) : null}
      {!data.isAdmin ? (
        <Alert className="mb-6">Only workspace admins can connect sources. You can still upload documents in Sources → Add source.</Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Hash className="size-5" /> Slack
            </CardTitle>
            <CardDescription>Sync decision threads from chosen channels, and log decisions with /decision or the “Log as decision” message shortcut.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {slackConnectors.length ? <ConnectorList rows={slackConnectors} /> : null}
            {data.slack ? (
              <p className="text-sm text-muted-foreground">
                Connected to <span className="font-medium text-foreground">{data.slack.team_name}</span>. /decision:{' '}
                {slashMode ? <Badge variant="success">active via {slashMode}</Badge> : <Badge variant="warning">set SLACK_APP_TOKEN to enable</Badge>}
              </p>
            ) : data.isAdmin ? (
              <>
                {slackOAuthEnabled() ? (
                  <Button asChild>
                    <a href="/api/integrations/slack/start">Add to Slack</a>
                  </Button>
                ) : null}
                <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                  <li>
                    Create a Slack app from the manifest in <code className="rounded bg-muted px-1">slack-app-manifest.yml</code> (api.slack.com/apps → Create New App → From a manifest).
                  </li>
                  <li>Install it to your workspace, then copy the Bot User OAuth Token.</li>
                  <li>For /decision, create an App-Level Token (connections:write) and set SLACK_APP_TOKEN in .env.</li>
                </ol>
                <SlackTokenForm />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Not connected.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HardDrive className="size-5" /> Google Drive
            </CardTitle>
            <CardDescription>Index PRDs, RFCs, research and readouts from chosen folders (including shared drives). Read-only access.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {driveConnectors.length ? <ConnectorList rows={driveConnectors} /> : null}
            {data.isAdmin ? (
              googleEnabled() ? (
                <Button asChild variant={driveConnectors.length ? 'outline' : 'default'}>
                  <a href="/api/integrations/google/start">{driveConnectors.length ? 'Connect another Google account' : 'Connect Google Drive'}</a>
                </Button>
              ) : (
                <div className="flex flex-col gap-2 text-sm text-muted-foreground">
                  <p>An admin of this Productlore server needs to create a Google OAuth client once:</p>
                  <ol className="list-decimal space-y-1 pl-5">
                    <li>Google Cloud Console → enable the Google Drive API.</li>
                    <li>OAuth consent screen → add yourself as a test user.</li>
                    <li>
                      Credentials → OAuth client ID (Web application) with redirect URI <code className="break-all rounded bg-muted px-1">{googleRedirectUri()}</code>
                    </li>
                    <li>Put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env and restart.</li>
                  </ol>
                  <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    Open Google Cloud Console <ExternalLink className="size-3" />
                  </a>
                </div>
              )
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TicketCheck className="size-5" /> Jira Cloud
            </CardTitle>
            <CardDescription>Issues and comments matching a JQL query, using an Atlassian API token.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ConnectorList rows={data.connectors.filter((k) => k.kind === 'jira')} />
            {data.isAdmin ? (
              <Button asChild variant="outline">
                <Link href="/settings#connectors">Add a Jira connector</Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileUp className="size-5" /> Upload or paste
            </CardTitle>
            <CardDescription>Exports, meeting notes, a pasted Slack thread: anything with the reasoning behind a decision.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/sources/upload">Add a document</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        All ingested text is treated as untrusted: it is sanitised, scanned for prompt injection, and high-risk content is quarantined before it can reach the AI model. Credentials are encrypted at rest.
      </p>
    </>
  )
}
