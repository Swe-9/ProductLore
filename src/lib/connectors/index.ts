/**
 * Source connectors. Each connector pulls content incrementally (using a
 * stored cursor) and hands normalised items to `ingestDocument`, which treats
 * everything as untrusted. Credentials are stored AES-256-GCM encrypted and are
 * only decrypted by the worker (or, for admin-only pickers, server-side after
 * an RLS-checked admin authorisation).
 */
import { z } from 'zod'
import { env } from '@/lib/env'
import { slackGet } from '@/lib/integrations/slack/api'
import type { IngestInput } from '@/lib/services/indexing'

export interface SyncContext {
  config: Record<string, unknown>
  secret: Record<string, string>
  cursor: Record<string, unknown>
}

export interface SyncResult {
  items: Omit<IngestInput, 'connectorId' | 'areaId'>[]
  cursor: Record<string, unknown>
}

export type ConnectorKind = 'slack' | 'gdrive' | 'jira' | 'linear' | 'notion' | 'confluence'

export interface Connector {
  kind: ConnectorKind
  configSchema: z.ZodType<Record<string, unknown>>
  secretSchema: z.ZodType<Record<string, string>>
  sync(ctx: SyncContext): Promise<SyncResult>
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as T
}

// ---------------------------------------------------------------------------
// Slack: channel history + threads via a bot token (channels:history,
// groups:history, users:read). Each top-level message (with its thread) is one
// document so citations point at a specific conversation.
// ---------------------------------------------------------------------------

const slackConfig = z.object({
  channelIds: z.array(z.string().regex(/^[A-Z0-9]+$/)).max(100),
  channelNames: z.record(z.string(), z.string()).optional(),
  workspaceDomain: z.string().regex(/^[a-z0-9-]*$/).optional(),
  /** First sync looks back this many days (default 180). */
  lookbackDays: z.number().int().min(1).max(3650).optional(),
})
const slackSecret = z.object({ botToken: z.string().startsWith('xox') })

interface SlackMessage {
  ts: string
  text?: string
  user?: string
  bot_id?: string
  subtype?: string
  reply_count?: number
  thread_ts?: string
}

const SKIP_SUBTYPES = new Set(['channel_join', 'channel_leave', 'channel_topic', 'channel_purpose', 'channel_name', 'bot_add', 'bot_remove', 'pinned_item', 'reminder_add'])

/** Replace <@U123> mentions with names and strip Slack link markup. */
export function slackToPlain(text: string, names: Map<string, string>): string {
  return text
    .replace(/<@([A-Z0-9]+)(?:\|[^>]+)?>/g, (_, id: string) => `@${names.get(id) ?? id}`)
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export const slackConnector: Connector = {
  kind: 'slack',
  configSchema: slackConfig,
  secretSchema: slackSecret,
  async sync(ctx) {
    const config = slackConfig.parse(ctx.config)
    const { botToken } = slackSecret.parse(ctx.secret)
    const cursor = { ...(ctx.cursor as Record<string, string>) }
    const names = new Map<string, string>()
    const nameOf = async (id: string | undefined) => {
      if (!id) return 'unknown'
      if (!names.has(id)) {
        try {
          const u = await slackGet<{ user: { real_name?: string; name?: string; profile?: { display_name?: string; real_name?: string } } }>('users.info', botToken, { user: id })
          names.set(id, u.user.profile?.real_name || u.user.real_name || u.user.profile?.display_name || u.user.name || id)
        } catch {
          names.set(id, id)
        }
      }
      return names.get(id)!
    }
    const items: SyncResult['items'] = []
    const lookback = String(Math.floor(Date.now() / 1000) - (config.lookbackDays ?? 180) * 86_400)
    for (const channel of config.channelIds) {
      const channelName = config.channelNames?.[channel] ?? channel
      const oldest = cursor[channel] ?? lookback
      let next: string | undefined
      let newest = oldest
      do {
        const page = await slackGet<{ messages: SlackMessage[]; response_metadata?: { next_cursor?: string } }>('conversations.history', botToken, {
          channel,
          oldest,
          limit: '200',
          cursor: next,
        })
        for (const m of page.messages) {
          if (Number(m.ts) > Number(newest)) newest = m.ts
          if ((m.subtype && SKIP_SUBTYPES.has(m.subtype)) || (m.thread_ts && m.thread_ts !== m.ts)) continue
          let thread: SlackMessage[] = [m]
          if (m.reply_count) {
            const replies = await slackGet<{ messages?: SlackMessage[] }>('conversations.replies', botToken, { channel, ts: m.ts, limit: '200' }).catch(() => null)
            if (replies?.messages?.length) thread = replies.messages
          }
          const lines: string[] = []
          for (const r of thread) {
            if (!r.text?.trim() || (r.subtype && SKIP_SUBTYPES.has(r.subtype))) continue
            for (const id of r.text.match(/<@([A-Z0-9]+)/g) ?? []) await nameOf(id.slice(2))
            lines.push(`${r.user ? await nameOf(r.user) : 'bot'}: ${slackToPlain(r.text, names)}`)
          }
          if (lines.length === 0) continue
          const when = new Date(Number(m.ts) * 1000)
          const author = m.user ? await nameOf(m.user) : null
          items.push({
            sourceType: 'slack',
            externalId: `${channel}:${m.ts}`,
            title: `Slack #${channelName} - ${author ?? 'message'} - ${when.toISOString().slice(0, 10)}`,
            content: lines.join('\n'),
            author,
            sourceCreatedAt: when.toISOString(),
            url: config.workspaceDomain ? `https://${config.workspaceDomain}.slack.com/archives/${channel}/p${m.ts.replace('.', '')}` : null,
            metadata: { channel, channelName, replies: thread.length - 1 },
          })
        }
        next = page.response_metadata?.next_cursor || undefined
      } while (next)
      cursor[channel] = newest
    }
    return { items, cursor }
  },
}

// ---------------------------------------------------------------------------
// Google Drive: Docs / Slides / Sheets (exported) and text files in selected
// folders, recursively, including shared drives. OAuth refresh token with
// drive.readonly, connected via "Connect Google Drive".
// ---------------------------------------------------------------------------

const gdriveConfig = z.object({
  folderIds: z.array(z.string().regex(/^[\w-]+$/)).max(20),
  folderNames: z.record(z.string(), z.string()).optional(),
  account: z.string().optional(),
})
const gdriveSecret = z.object({ refreshToken: z.string().min(10) })

export async function googleAccessToken(refreshToken: string): Promise<string> {
  const e = env()
  if (!e.GOOGLE_CLIENT_ID || !e.GOOGLE_CLIENT_SECRET) throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not configured')
  const res = await fetch(e.GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: e.GOOGLE_CLIENT_ID, client_secret: e.GOOGLE_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`Google token refresh failed (HTTP ${res.status}). Reconnect Google Drive in Sources.`)
  return ((await res.json()) as { access_token: string }).access_token
}

const EXPORTABLE: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
}
const FOLDER = 'application/vnd.google-apps.folder'
const MAX_FOLDERS = 200
const MAX_FILE_BYTES = 2_000_000

interface DriveFile {
  id: string
  name: string
  mimeType: string
  modifiedTime: string
  createdTime: string
  webViewLink?: string
  size?: string
  owners?: { displayName: string }[]
  lastModifyingUser?: { displayName: string }
}

export const gdriveConnector: Connector = {
  kind: 'gdrive',
  configSchema: gdriveConfig,
  secretSchema: gdriveSecret,
  async sync(ctx) {
    const config = gdriveConfig.parse(ctx.config)
    const api = env().GOOGLE_API_BASE
    const token = await googleAccessToken(gdriveSecret.parse(ctx.secret).refreshToken)
    const headers = { authorization: `Bearer ${token}` }
    const since = (ctx.cursor.modifiedSince as string | undefined) ?? '1970-01-01T00:00:00Z'
    let maxModified = since
    const items: SyncResult['items'] = []
    const queue = [...config.folderIds]
    const seen = new Set<string>()
    while (queue.length && seen.size < MAX_FOLDERS) {
      const folder = queue.shift()!
      if (seen.has(folder)) continue
      seen.add(folder)
      let pageToken: string | undefined
      do {
        const url = new URL(`${api}/drive/v3/files`)
        url.searchParams.set('q', `'${folder}' in parents and trashed = false`)
        url.searchParams.set('fields', 'nextPageToken, files(id, name, mimeType, modifiedTime, createdTime, webViewLink, size, owners(displayName), lastModifyingUser(displayName))')
        url.searchParams.set('pageSize', '200')
        url.searchParams.set('supportsAllDrives', 'true')
        url.searchParams.set('includeItemsFromAllDrives', 'true')
        if (pageToken) url.searchParams.set('pageToken', pageToken)
        const page = await getJson<{ nextPageToken?: string; files: DriveFile[] }>(url.toString(), headers)
        for (const f of page.files) {
          if (f.mimeType === FOLDER) {
            if (/^[\w-]+$/.test(f.id)) queue.push(f.id)
            continue
          }
          if (f.modifiedTime <= since) continue
          if (f.modifiedTime > maxModified) maxModified = f.modifiedTime
          const exportMime = EXPORTABLE[f.mimeType]
          let contentUrl: string | null = null
          if (exportMime) contentUrl = `${api}/drive/v3/files/${f.id}/export?mimeType=${encodeURIComponent(exportMime)}`
          else if ((f.mimeType.startsWith('text/') || f.mimeType === 'application/json') && Number(f.size ?? 0) <= MAX_FILE_BYTES) contentUrl = `${api}/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`
          if (!contentUrl) continue
          const res = await fetch(contentUrl, { headers, signal: AbortSignal.timeout(60_000) })
          if (!res.ok) continue
          const content = (await res.text()).slice(0, 500_000)
          if (!content.trim()) continue
          items.push({
            sourceType: 'gdrive',
            externalId: f.id,
            title: f.name,
            content,
            url: f.webViewLink ?? null,
            author: f.owners?.[0]?.displayName ?? f.lastModifyingUser?.displayName ?? null,
            sourceCreatedAt: f.createdTime,
            metadata: { mimeType: f.mimeType, folder },
          })
        }
        pageToken = page.nextPageToken
      } while (pageToken)
    }
    return { items, cursor: { modifiedSince: maxModified } }
  },
}

// ---------------------------------------------------------------------------
// Jira Cloud: issues + comments via JQL, using email + API token.
// ---------------------------------------------------------------------------

const jiraConfig = z.object({ baseUrl: z.string().url().refine((u) => u.startsWith('https://')), jql: z.string().min(3).max(1000), syncTasks: z.boolean().optional() })
const jiraSecret = z.object({ email: z.string().email(), apiToken: z.string().min(8) })

interface AdfNode {
  type?: string
  text?: string
  content?: AdfNode[]
}

/** Atlassian Document Format -> plain text. */
export function adfToText(node: unknown): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  const n = node as AdfNode
  const inner = (n.content ?? []).map(adfToText).join(n.type === 'doc' ? '\n' : '')
  if (n.type === 'text') return n.text ?? ''
  if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'listItem') return `${inner}\n`
  if (n.type === 'hardBreak') return '\n'
  return inner
}

export const jiraConnector: Connector = {
  kind: 'jira',
  configSchema: jiraConfig,
  secretSchema: jiraSecret,
  async sync(ctx) {
    const config = jiraConfig.parse(ctx.config)
    const { email, apiToken } = jiraSecret.parse(ctx.secret)
    const headers = { authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`, accept: 'application/json' }
    const since = (ctx.cursor.updatedSince as string | undefined) ?? null
    const jql = since ? `(${config.jql}) AND updated > "${since}" ORDER BY updated ASC` : `(${config.jql}) ORDER BY updated ASC`
    const items: SyncResult['items'] = []
    let maxUpdated = since
    let nextPageToken: string | undefined
    do {
      const url = new URL(`${config.baseUrl.replace(/\/$/, '')}/rest/api/3/search/jql`)
      url.searchParams.set('jql', jql)
      url.searchParams.set('fields', 'summary,description,comment,created,updated,reporter,status')
      url.searchParams.set('maxResults', '100')
      if (nextPageToken) url.searchParams.set('nextPageToken', nextPageToken)
      const page = await getJson<{
        issues: { key: string; fields: { summary: string; description: unknown; created: string; updated: string; reporter?: { displayName: string }; status?: { name: string }; comment?: { comments: { author?: { displayName: string }; body: unknown }[] } } }[]
        nextPageToken?: string
      }>(url.toString(), headers)
      for (const issue of page.issues) {
        const f = issue.fields
        const updated = f.updated.slice(0, 16).replace('T', ' ')
        if (!maxUpdated || updated > maxUpdated) maxUpdated = updated
        const comments = (f.comment?.comments ?? []).map((cm) => `${cm.author?.displayName ?? 'unknown'}: ${adfToText(cm.body).trim()}`)
        items.push({
          sourceType: 'jira',
          externalId: issue.key,
          title: `${issue.key}: ${f.summary}`,
          content: [f.summary, adfToText(f.description).trim(), f.status ? `Status: ${f.status.name}` : '', ...comments].filter(Boolean).join('\n'),
          url: `${config.baseUrl.replace(/\/$/, '')}/browse/${issue.key}`,
          author: f.reporter?.displayName ?? null,
          sourceCreatedAt: f.created,
          metadata: { status: f.status?.name },
        })
      }
      nextPageToken = page.nextPageToken
    } while (nextPageToken)
    return { items, cursor: { updatedSince: maxUpdated } }
  },
}

// ---------------------------------------------------------------------------
// Linear: issues (with comments) via the GraphQL API and a personal API key.
// ---------------------------------------------------------------------------

const linearConfig = z.object({ teamKeys: z.array(z.string().regex(/^[A-Z0-9]{1,10}$/)).max(20).default([]), workspaceSlug: z.string().regex(/^[a-z0-9-]*$/).optional(), syncTasks: z.boolean().optional() })
const linearSecret = z.object({ apiKey: z.string().startsWith('lin_api_') })

export const linearConnector: Connector = {
  kind: 'linear',
  configSchema: linearConfig,
  secretSchema: linearSecret,
  async sync(ctx) {
    const config = linearConfig.parse(ctx.config)
    const { apiKey } = linearSecret.parse(ctx.secret)
    const since = (ctx.cursor.updatedSince as string | undefined) ?? null
    const filter: Record<string, unknown> = {}
    if (since) filter.updatedAt = { gt: since }
    if (config.teamKeys.length) filter.team = { key: { in: config.teamKeys } }
    const items: SyncResult['items'] = []
    let maxUpdated = since
    let after: string | null = null
    for (let page = 0; page < 50; page++) {
      const res = await fetch(env().LINEAR_API_URL, {
        method: 'POST',
        headers: { authorization: apiKey, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          query: `query($filter: IssueFilter, $after: String) { issues(first: 50, after: $after, filter: $filter, orderBy: updatedAt) {
            nodes { identifier title description url createdAt updatedAt state { name } creator { name } comments { nodes { body user { name } } } }
            pageInfo { hasNextPage endCursor } } }`,
          variables: { filter, after },
        }),
      })
      if (!res.ok) throw new Error(`Linear HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
      const body = (await res.json()) as {
        errors?: { message: string }[]
        data?: { issues: { nodes: { identifier: string; title: string; description: string | null; url: string; createdAt: string; updatedAt: string; state?: { name: string }; creator?: { name: string }; comments: { nodes: { body: string; user?: { name: string } }[] } }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }
      }
      if (body.errors?.length) throw new Error(`Linear: ${body.errors[0]!.message}`)
      const issues = body.data!.issues
      for (const i of issues.nodes) {
        if (!maxUpdated || i.updatedAt > maxUpdated) maxUpdated = i.updatedAt
        items.push({
          sourceType: 'linear',
          externalId: i.identifier,
          title: `${i.identifier}: ${i.title}`,
          content: [i.title, (i.description ?? '').trim(), i.state ? `Status: ${i.state.name}` : '', ...i.comments.nodes.map((cm) => `${cm.user?.name ?? 'unknown'}: ${cm.body.trim()}`)].filter(Boolean).join('\n'),
          url: i.url,
          author: i.creator?.name ?? null,
          sourceCreatedAt: i.createdAt,
          metadata: { status: i.state?.name },
        })
      }
      if (!issues.pageInfo.hasNextPage) break
      after = issues.pageInfo.endCursor
    }
    return { items, cursor: { updatedSince: maxUpdated } }
  },
}

// ---------------------------------------------------------------------------
// Notion: pages shared with an internal integration, as plain text.
// ---------------------------------------------------------------------------

const notionConfig = z.object({ query: z.string().max(200).default('') })
const notionSecret = z.object({ token: z.string().regex(/^(secret_|ntn_)[\w]+$/) })

interface NotionRich {
  plain_text?: string
}
interface NotionBlock {
  id: string
  type: string
  has_children?: boolean
  [k: string]: unknown
}

export function notionBlockText(b: NotionBlock): string {
  const v = b[b.type] as { rich_text?: NotionRich[]; title?: string } | undefined
  const t = (v?.rich_text ?? []).map((r) => r.plain_text ?? '').join('')
  if (b.type.startsWith('heading')) return `\n${t}`
  if (b.type === 'bulleted_list_item' || b.type === 'numbered_list_item' || b.type === 'to_do') return `- ${t}`
  if (b.type === 'child_page') return `\n[Subpage: ${v?.title ?? ''}]`
  return t
}

export const notionConnector: Connector = {
  kind: 'notion',
  configSchema: notionConfig,
  secretSchema: notionSecret,
  async sync(ctx) {
    const config = notionConfig.parse(ctx.config)
    const { token } = notionSecret.parse(ctx.secret)
    const api = env().NOTION_API_URL
    const headers = { authorization: `Bearer ${token}`, 'notion-version': '2022-06-28', 'content-type': 'application/json' }
    const since = (ctx.cursor.editedSince as string | undefined) ?? null
    const items: SyncResult['items'] = []
    let maxEdited = since
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const res = await fetch(`${api}/search`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ query: config.query, filter: { property: 'object', value: 'page' }, sort: { direction: 'ascending', timestamp: 'last_edited_time' }, page_size: 50, start_cursor: cursor }),
      })
      if (!res.ok) throw new Error(`Notion HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
      const r = (await res.json()) as { results: { id: string; url: string; created_time: string; last_edited_time: string; created_by?: { id: string }; properties: Record<string, { type: string; title?: NotionRich[] }> }[]; has_more: boolean; next_cursor: string | null }
      for (const p of r.results) {
        if (since && p.last_edited_time <= since) continue
        if (!maxEdited || p.last_edited_time > maxEdited) maxEdited = p.last_edited_time
        const titleProp = Object.values(p.properties).find((x) => x.type === 'title')
        const title = (titleProp?.title ?? []).map((t) => t.plain_text ?? '').join('') || 'Untitled'
        const lines: string[] = []
        let bc: string | undefined
        for (let i = 0; i < 10; i++) {
          const u = new URL(`${api}/blocks/${p.id}/children`)
          u.searchParams.set('page_size', '100')
          if (bc) u.searchParams.set('start_cursor', bc)
          const blocks = await getJson<{ results: NotionBlock[]; has_more: boolean; next_cursor: string | null }>(u.toString(), headers)
          lines.push(...blocks.results.map(notionBlockText).filter((x) => x.trim()))
          if (!blocks.has_more || !blocks.next_cursor) break
          bc = blocks.next_cursor
        }
        items.push({ sourceType: 'notion', externalId: p.id, title, content: [title, ...lines].join('\n'), url: p.url, author: null, sourceCreatedAt: p.created_time, metadata: { editedAt: p.last_edited_time } })
      }
      if (!r.has_more || !r.next_cursor) break
      cursor = r.next_cursor
    }
    return { items, cursor: { editedSince: maxEdited } }
  },
}

// ---------------------------------------------------------------------------
// Confluence Cloud: pages via CQL, using email + API token (same as Jira).
// ---------------------------------------------------------------------------

const confluenceConfig = z.object({ baseUrl: z.string().url().refine((u) => u.startsWith('https://')), cql: z.string().min(3).max(1000).default('type = page') })
const confluenceSecret = z.object({ email: z.string().email(), apiToken: z.string().min(8) })

export function storageToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|h[1-6]|li|tr|div)>/gi, '\n')
    .replace(/<br\s*\/?>(?!\n)/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export const confluenceConnector: Connector = {
  kind: 'confluence',
  configSchema: confluenceConfig,
  secretSchema: confluenceSecret,
  async sync(ctx) {
    const config = confluenceConfig.parse(ctx.config)
    const { email, apiToken } = confluenceSecret.parse(ctx.secret)
    const base = config.baseUrl.replace(/\/$/, '')
    const headers = { authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`, accept: 'application/json' }
    const since = (ctx.cursor.modifiedSince as string | undefined) ?? null
    const cql = since ? `(${config.cql}) and lastmodified > "${since}" order by lastmodified asc` : `(${config.cql}) order by lastmodified asc`
    const items: SyncResult['items'] = []
    let maxMod = since
    let start = 0
    for (let page = 0; page < 40; page++) {
      const u = new URL(`${base}/wiki/rest/api/content/search`)
      u.searchParams.set('cql', cql)
      u.searchParams.set('limit', '50')
      u.searchParams.set('start', String(start))
      u.searchParams.set('expand', 'body.storage,version,history')
      const r = await getJson<{ results: { id: string; title: string; _links: { webui: string }; body?: { storage?: { value: string } }; version?: { when: string; by?: { displayName: string } }; history?: { createdDate: string; createdBy?: { displayName: string } } }[]; size: number; _links: { next?: string } }>(u.toString(), headers)
      for (const p of r.results) {
        const when = (p.version?.when ?? '').slice(0, 16).replace('T', ' ')
        if (when && (!maxMod || when > maxMod)) maxMod = when
        items.push({
          sourceType: 'confluence',
          externalId: p.id,
          title: p.title,
          content: [p.title, storageToText(p.body?.storage?.value ?? '')].filter(Boolean).join('\n'),
          url: `${base}/wiki${p._links.webui}`,
          author: p.history?.createdBy?.displayName ?? p.version?.by?.displayName ?? null,
          sourceCreatedAt: p.history?.createdDate ?? null,
          metadata: {},
        })
      }
      if (!r._links.next || r.results.length === 0) break
      start += r.results.length
    }
    return { items, cursor: { modifiedSince: maxMod } }
  },
}

export const CONNECTORS: Record<ConnectorKind, Connector> = {
  slack: slackConnector,
  gdrive: gdriveConnector,
  jira: jiraConnector,
  linear: linearConnector,
  notion: notionConnector,
  confluence: confluenceConnector,
}
