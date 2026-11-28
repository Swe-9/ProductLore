/**
 * Connecting sources: Slack (bot token or OAuth) and Google Drive (OAuth).
 *
 * Authorisation pattern: every function first performs an RLS-scoped tenant
 * query that only succeeds for admins of the workspace (connectors write
 * policies require admin), and only then reads the encrypted secret with the
 * owner connection, re-checking workspace_id. Secrets never reach the browser.
 */
import { z } from 'zod'
import { googleAccessToken } from '@/lib/connectors'
import { type TenantContext, maybeOne, withOwner, withTenant } from '@/lib/db'
import { env } from '@/lib/env'
import { enqueue } from '@/lib/jobs/queue'
import { decryptSecret, encryptSecret } from '@/lib/security/crypto'
import { audit } from '@/lib/services/audit'
import { SlackApiError, slackApi, slackGet } from './slack/api'

export class IntegrationError extends Error {}

export const SLACK_BOT_SCOPES = ['commands', 'chat:write', 'channels:history', 'channels:read', 'channels:join', 'groups:history', 'groups:read', 'users:read', 'users:read.email']

async function assertAdmin(ctx: TenantContext) {
  const r = await withTenant(ctx, (c) => maybeOne<{ role: string }>(c, `select role from memberships where user_id = $1`, [ctx.userId]))
  if (!r || !['owner', 'admin'].includes(r.role)) throw new IntegrationError('Only workspace admins can manage connected sources.')
}

/** Decrypted secret for a connector the admin can see (RLS-checked first). */
export async function connectorSecret(ctx: TenantContext, connectorId: string): Promise<{ kind: string; config: Record<string, unknown>; secret: Record<string, string> }> {
  await assertAdmin(ctx)
  const visible = await withTenant(ctx, (c) => maybeOne<{ id: string }>(c, `select id from connectors where id = $1`, [connectorId]))
  if (!visible) throw new IntegrationError('Connector not found.')
  const row = await withOwner((c) =>
    maybeOne<{ kind: string; config: Record<string, unknown>; secret_ciphertext: string | null }>(c, `select kind, config, secret_ciphertext from connectors where id = $1 and workspace_id = $2`, [connectorId, ctx.workspaceId]),
  )
  if (!row?.secret_ciphertext) throw new IntegrationError('Connector has no credentials.')
  return { kind: row.kind, config: row.config, secret: JSON.parse(decryptSecret(row.secret_ciphertext)) as Record<string, string> }
}

// ---------------------------------------------------------------------------
// Slack
// ---------------------------------------------------------------------------

export interface SlackInstall {
  botToken: string
  teamId: string
  teamName: string
  teamDomain: string | null
  botUserId: string
  scopes: string
}

/** Validates a pasted bot token with auth.test and connects it. */
export async function connectSlackWithToken(ctx: TenantContext, rawToken: string): Promise<string> {
  const botToken = z.string().trim().regex(/^xoxb-[\w-]+$/, 'Paste the Bot User OAuth Token (starts with xoxb-)').parse(rawToken)
  await assertAdmin(ctx)
  let auth: { team: string; team_id: string; url?: string; user_id: string }
  try {
    auth = await slackApi('auth.test', botToken)
  } catch (err) {
    throw new IntegrationError(err instanceof SlackApiError ? `Slack rejected the token (${err.code}).` : 'Could not reach Slack.')
  }
  const domain = auth.url ? (/^https:\/\/([a-z0-9-]+)\.slack\.com/.exec(auth.url)?.[1] ?? null) : null
  return saveSlackInstallation(ctx, { botToken, teamId: auth.team_id, teamName: auth.team, teamDomain: domain, botUserId: auth.user_id, scopes: '' })
}

export async function saveSlackInstallation(ctx: TenantContext, inst: SlackInstall): Promise<string> {
  await assertAdmin(ctx)
  const other = await withOwner((c) => maybeOne<{ workspace_id: string }>(c, `select workspace_id from slack_installations where team_id = $1`, [inst.teamId]))
  if (other && other.workspace_id !== ctx.workspaceId) throw new IntegrationError(`Slack workspace "${inst.teamName}" is already connected to another Productlore workspace.`)
  const secret = encryptSecret(JSON.stringify({ botToken: inst.botToken }))
  // Connector row through RLS (requires admin), installation row as owner (no tenant grants).
  const connectorId = await withTenant(ctx, async (c) => {
    const existing = await maybeOne<{ id: string }>(c, `select id from connectors where kind = 'slack' and coalesce((config->>'demo')::boolean, false) = false order by created_at limit 1`)
    if (existing) {
      await c.query(`update connectors set secret_ciphertext = $2, status = 'idle', last_error = null where id = $1`, [existing.id, secret])
      return existing.id
    }
    const r = await c.query<{ id: string }>(
      `insert into connectors (workspace_id, kind, name, config, secret_ciphertext) values ($1, 'slack', $2, $3, $4) returning id`,
      [ctx.workspaceId, `Slack - ${inst.teamName}`.slice(0, 120), { channelIds: [], channelNames: {}, workspaceDomain: inst.teamDomain ?? undefined }, secret],
    )
    await audit(c, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'connector.created', entity: 'connector', entityId: r.rows[0]!.id, data: { kind: 'slack', team: inst.teamName } })
    return r.rows[0]!.id
  })
  await withOwner((c) =>
    c.query(
      `insert into slack_installations (workspace_id, team_id, team_name, team_domain, bot_user_id, bot_token_ciphertext, scopes, connector_id, installed_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (workspace_id) do update set team_id = excluded.team_id, team_name = excluded.team_name, team_domain = excluded.team_domain,
         bot_user_id = excluded.bot_user_id, bot_token_ciphertext = excluded.bot_token_ciphertext, scopes = excluded.scopes,
         connector_id = excluded.connector_id, installed_by = excluded.installed_by`,
      [ctx.workspaceId, inst.teamId, inst.teamName, inst.teamDomain, inst.botUserId, secret, inst.scopes, connectorId, ctx.userId],
    ),
  )
  return connectorId
}

export interface SlackChannel {
  id: string
  name: string
  isPrivate: boolean
  isMember: boolean
  members: number
}

export async function listSlackChannels(ctx: TenantContext, connectorId: string): Promise<SlackChannel[]> {
  const { kind, secret } = await connectorSecret(ctx, connectorId)
  if (kind !== 'slack') throw new IntegrationError('Not a Slack connector.')
  const out: SlackChannel[] = []
  let cursor: string | undefined
  do {
    const page = await slackGet<{ channels: { id: string; name: string; is_private: boolean; is_member: boolean; num_members?: number }[]; response_metadata?: { next_cursor?: string } }>(
      'conversations.list',
      secret.botToken!,
      { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '200', cursor },
    )
    out.push(...page.channels.map((ch) => ({ id: ch.id, name: ch.name, isPrivate: ch.is_private, isMember: ch.is_member, members: ch.num_members ?? 0 })))
    cursor = page.response_metadata?.next_cursor || undefined
  } while (cursor && out.length < 1000)
  return out.sort((a, b) => Number(b.isMember) - Number(a.isMember) || a.name.localeCompare(b.name))
}

/** Saves the channel selection, joins public channels the bot is not in, and queues a sync. */
export async function setSlackChannels(ctx: TenantContext, connectorId: string, channelIds: string[]): Promise<{ joined: number; skipped: string[] }> {
  const ids = z.array(z.string().regex(/^[A-Z0-9]+$/)).max(100).parse(channelIds)
  const channels = await listSlackChannels(ctx, connectorId)
  const { secret } = await connectorSecret(ctx, connectorId)
  const byId = new Map(channels.map((c) => [c.id, c]))
  const selected: SlackChannel[] = []
  const skipped: string[] = []
  let joined = 0
  for (const id of ids) {
    const ch = byId.get(id)
    if (!ch) continue
    if (!ch.isMember) {
      if (ch.isPrivate) {
        skipped.push(`#${ch.name} (private: invite the Productlore app with /invite @Productlore)`)
        continue
      }
      try {
        await slackApi('conversations.join', secret.botToken!, { channel: id })
        joined++
      } catch (err) {
        skipped.push(`#${ch.name} (${err instanceof SlackApiError ? err.code : 'join failed'})`)
        continue
      }
    }
    selected.push(ch)
  }
  await withTenant(ctx, async (c) => {
    await c.query(`update connectors set config = config || $2 where id = $1`, [connectorId, { channelIds: selected.map((s) => s.id), channelNames: Object.fromEntries(selected.map((s) => [s.id, s.name])) }])
    if (selected.length) await enqueue(c, ctx.workspaceId, 'connector.sync', { connectorId }, { dedupeKey: `sync:${connectorId}`, priority: 40 })
    await audit(c, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'connector.configured', entity: 'connector', entityId: connectorId, data: { channels: selected.map((s) => s.name) } })
  })
  return { joined, skipped }
}

export function slackOAuthEnabled(): boolean {
  const e = env()
  return Boolean(e.SLACK_CLIENT_ID && e.SLACK_CLIENT_SECRET && e.APP_URL.startsWith('https://'))
}

export function slackAuthorizeUrl(state: string): string {
  const e = env()
  const u = new URL('https://slack.com/oauth/v2/authorize')
  u.searchParams.set('client_id', e.SLACK_CLIENT_ID!)
  u.searchParams.set('scope', SLACK_BOT_SCOPES.join(','))
  u.searchParams.set('redirect_uri', `${e.APP_URL}/api/integrations/slack/callback`)
  u.searchParams.set('state', state)
  return u.toString()
}

export async function exchangeSlackCode(code: string): Promise<SlackInstall> {
  const e = env()
  const res = await fetch(`${e.SLACK_API_BASE}/oauth.v2.access`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: e.SLACK_CLIENT_ID!, client_secret: e.SLACK_CLIENT_SECRET!, code, redirect_uri: `${e.APP_URL}/api/integrations/slack/callback` }),
    signal: AbortSignal.timeout(15_000),
  })
  const j = (await res.json()) as { ok: boolean; error?: string; access_token?: string; scope?: string; bot_user_id?: string; team?: { id: string; name: string } }
  if (!j.ok || !j.access_token || !j.team) throw new IntegrationError(`Slack install failed (${j.error ?? res.status}).`)
  let domain: string | null = null
  try {
    const auth = await slackApi<{ url?: string }>('auth.test', j.access_token)
    domain = auth.url ? (/^https:\/\/([a-z0-9-]+)\.slack\.com/.exec(auth.url)?.[1] ?? null) : null
  } catch {
    /* optional */
  }
  return { botToken: j.access_token, teamId: j.team.id, teamName: j.team.name, teamDomain: domain, botUserId: j.bot_user_id ?? '', scopes: j.scope ?? '' }
}

// ---------------------------------------------------------------------------
// Google Drive
// ---------------------------------------------------------------------------

export function googleEnabled(): boolean {
  const e = env()
  return Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET)
}

export function googleRedirectUri(): string {
  return `${env().APP_URL}/api/integrations/google/callback`
}

export function googleAuthorizeUrl(state: string): string {
  const e = env()
  const u = new URL(e.GOOGLE_AUTH_URL)
  u.searchParams.set('client_id', e.GOOGLE_CLIENT_ID!)
  u.searchParams.set('redirect_uri', googleRedirectUri())
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', 'https://www.googleapis.com/auth/drive.readonly')
  u.searchParams.set('access_type', 'offline')
  u.searchParams.set('prompt', 'consent')
  u.searchParams.set('include_granted_scopes', 'true')
  u.searchParams.set('state', state)
  return u.toString()
}

/** Exchanges the code, stores the refresh token encrypted, returns the new connector id. */
export async function completeGoogleConnect(ctx: TenantContext, code: string): Promise<string> {
  await assertAdmin(ctx)
  const e = env()
  const res = await fetch(e.GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: e.GOOGLE_CLIENT_ID!, client_secret: e.GOOGLE_CLIENT_SECRET!, redirect_uri: googleRedirectUri(), grant_type: 'authorization_code' }),
    signal: AbortSignal.timeout(15_000),
  })
  const tok = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string; error_description?: string }
  if (!res.ok || !tok.access_token) throw new IntegrationError(`Google sign-in failed (${tok.error_description ?? tok.error ?? res.status}).`)
  if (!tok.refresh_token) throw new IntegrationError('Google did not return a refresh token. Remove Productlore at myaccount.google.com/permissions and connect again.')
  const about = await fetch(`${e.GOOGLE_API_BASE}/drive/v3/about?fields=user(emailAddress,displayName)`, { headers: { authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(15_000) })
  const account = about.ok ? ((await about.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? 'Google account' : 'Google account'
  return withTenant(ctx, async (c) => {
    const r = await c.query<{ id: string }>(
      `insert into connectors (workspace_id, kind, name, config, secret_ciphertext) values ($1, 'gdrive', $2, $3, $4) returning id`,
      [ctx.workspaceId, `Google Drive - ${account}`.slice(0, 120), { folderIds: [], folderNames: {}, account }, encryptSecret(JSON.stringify({ refreshToken: tok.refresh_token }))],
    )
    await audit(c, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'connector.created', entity: 'connector', entityId: r.rows[0]!.id, data: { kind: 'gdrive', account } })
    return r.rows[0]!.id
  })
}

export interface DriveFolder {
  id: string
  name: string
  modifiedTime: string
  shared: boolean
}

export async function listDriveFolders(ctx: TenantContext, connectorId: string, search = ''): Promise<DriveFolder[]> {
  const { kind, secret } = await connectorSecret(ctx, connectorId)
  if (kind !== 'gdrive') throw new IntegrationError('Not a Google Drive connector.')
  const token = await googleAccessToken(secret.refreshToken!)
  const u = new URL(`${env().GOOGLE_API_BASE}/drive/v3/files`)
  const term = search.replace(/['\\]/g, '').slice(0, 100)
  u.searchParams.set('q', `mimeType = 'application/vnd.google-apps.folder' and trashed = false${term ? ` and name contains '${term}'` : ''}`)
  u.searchParams.set('fields', 'files(id, name, modifiedTime, shared)')
  u.searchParams.set('orderBy', 'modifiedTime desc')
  u.searchParams.set('pageSize', '50')
  u.searchParams.set('supportsAllDrives', 'true')
  u.searchParams.set('includeItemsFromAllDrives', 'true')
  const res = await fetch(u, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new IntegrationError(`Google Drive returned HTTP ${res.status}.`)
  return ((await res.json()) as { files: DriveFolder[] }).files.map((f) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime, shared: Boolean(f.shared) }))
}

/** Accepts folder ids or pasted Drive folder URLs. */
export function parseFolderRef(v: string): string | null {
  const m = /folders\/([\w-]+)/.exec(v) ?? /[?&]id=([\w-]+)/.exec(v) ?? /^([\w-]{10,})$/.exec(v.trim())
  return m?.[1] ?? null
}

export async function setDriveFolders(ctx: TenantContext, connectorId: string, folders: { id: string; name: string }[]) {
  const clean = folders.filter((f) => /^[\w-]+$/.test(f.id)).slice(0, 20)
  await connectorSecret(ctx, connectorId) // admin + ownership check
  await withTenant(ctx, async (c) => {
    await c.query(`update connectors set config = config || $2 where id = $1`, [connectorId, { folderIds: clean.map((f) => f.id), folderNames: Object.fromEntries(clean.map((f) => [f.id, f.name.slice(0, 200)])) }])
    if (clean.length) await enqueue(c, ctx.workspaceId, 'connector.sync', { connectorId }, { dedupeKey: `sync:${connectorId}`, priority: 40 })
    await audit(c, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'connector.configured', entity: 'connector', entityId: connectorId, data: { folders: clean.length } })
  })
}

export async function disconnectConnector(ctx: TenantContext, connectorId: string) {
  await assertAdmin(ctx)
  const row = await withTenant(ctx, async (c) => {
    const r = await c.query<{ kind: string }>(`delete from connectors where id = $1 returning kind`, [connectorId])
    if (r.rowCount) await audit(c, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'connector.deleted', entity: 'connector', entityId: connectorId })
    return r.rows[0]
  })
  if (row?.kind === 'slack') await withOwner((c) => c.query(`delete from slack_installations where workspace_id = $1`, [ctx.workspaceId]))
}
