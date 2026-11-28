/**
 * Two-way issue sync with Linear and Jira, so teams can move to Productlore
 * gradually: issues keep living in the old tool while work is planned here.
 *
 *  Pull (worker, every connector sync):  external issue -> Productlore task
 *     created if new; title / status / due date updated if the issue changed
 *     after our last sync (and we have no newer local edit).
 *  Push (worker job "task.push", queued when a synced task is edited):
 *     Productlore title / status / due date -> external issue.
 *  Conflicts: last writer wins by timestamp; every push and pull is audited.
 *
 * Status mapping uses the tool's own workflow categories, not names:
 * Linear state.type (backlog / unstarted / started / completed / canceled),
 * Jira statusCategory (new / indeterminate / done).
 */
import { z } from 'zod'
import { type Queryable, many, maybeOne } from '@/lib/db'
import { env } from '@/lib/env'
import type { TaskStatus } from '@/lib/services/tasks'

export interface ExternalIssue {
  source: 'linear' | 'jira'
  id: string
  key: string
  title: string
  description: string
  status: TaskStatus
  priority: 'urgent' | 'high' | 'medium' | 'low'
  due: string | null
  url: string
  updatedAt: string
  estimate: number | null
}

export const linearStatus = (type: string): TaskStatus => ({ backlog: 'backlog', triage: 'backlog', unstarted: 'todo', started: 'in_progress', completed: 'done', canceled: 'cancelled' } as Record<string, TaskStatus>)[type] ?? 'todo'
export const jiraStatus = (category: string, name = ''): TaskStatus => (category === 'done' ? 'done' : category === 'indeterminate' ? (/review/i.test(name) ? 'in_review' : 'in_progress') : /backlog/i.test(name) ? 'backlog' : 'todo')
const linearPriority = (p: number): ExternalIssue['priority'] => (p === 1 ? 'urgent' : p === 2 ? 'high' : p === 4 ? 'low' : 'medium')
const jiraPriority = (n = ''): ExternalIssue['priority'] => (/highest|blocker|critical/i.test(n) ? 'urgent' : /high/i.test(n) ? 'high' : /low/i.test(n) ? 'low' : 'medium')

async function linearGql<T>(apiKey: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(env().LINEAR_API_URL, { method: 'POST', headers: { authorization: apiKey, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`Linear HTTP ${res.status}`)
  const j = (await res.json()) as { data?: T; errors?: { message: string }[] }
  if (j.errors?.length) throw new Error(`Linear: ${j.errors[0]!.message}`)
  return j.data!
}

/** Open issues (and recently closed ones) to mirror as tasks. */
export async function fetchLinearIssues(config: { teamKeys: string[] }, apiKey: string, since: string | null): Promise<ExternalIssue[]> {
  const filter: Record<string, unknown> = {}
  if (config.teamKeys.length) filter.team = { key: { in: config.teamKeys } }
  if (since) filter.updatedAt = { gt: since }
  const out: ExternalIssue[] = []
  let after: string | null = null
  for (let i = 0; i < 20; i++) {
    const d: { issues: { nodes: { id: string; identifier: string; title: string; description: string | null; url: string; updatedAt: string; dueDate: string | null; priority: number; estimate: number | null; state: { type: string } }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await linearGql(
      apiKey,
      `query($filter: IssueFilter, $after: String) { issues(first: 50, after: $after, filter: $filter) { nodes { id identifier title description url updatedAt dueDate priority estimate state { type } } pageInfo { hasNextPage endCursor } } }`,
      { filter, after },
    )
    for (const n of d.issues.nodes)
      out.push({ source: 'linear', id: n.id, key: n.identifier, title: n.title, description: n.description ?? '', status: linearStatus(n.state.type), priority: linearPriority(n.priority), due: n.dueDate, url: n.url, updatedAt: n.updatedAt, estimate: n.estimate })
    if (!d.issues.pageInfo.hasNextPage) break
    after = d.issues.pageInfo.endCursor
  }
  return out
}

export async function pushLinearIssue(apiKey: string, issueId: string, t: { title: string; status: TaskStatus; due: string | null }) {
  // Find a workflow state of the matching type on the issue's team.
  const wanted = { backlog: 'backlog', todo: 'unstarted', in_progress: 'started', in_review: 'started', done: 'completed', cancelled: 'canceled' }[t.status]
  const d: { issue: { team: { states: { nodes: { id: string; type: string; position: number }[] } } } } = await linearGql(apiKey, `query($id: String!) { issue(id: $id) { team { states { nodes { id type position } } } } }`, { id: issueId })
  const state = d.issue.team.states.nodes.filter((s) => s.type === wanted).sort((a, b) => a.position - b.position)[0]
  await linearGql(apiKey, `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`, {
    id: issueId,
    input: { title: t.title, dueDate: t.due, ...(state ? { stateId: state.id } : {}) },
  })
}

export async function fetchJiraIssues(config: { baseUrl: string; jql: string }, auth: { email: string; apiToken: string }, since: string | null): Promise<ExternalIssue[]> {
  const base = config.baseUrl.replace(/\/$/, '')
  const headers = { authorization: `Basic ${Buffer.from(`${auth.email}:${auth.apiToken}`).toString('base64')}`, accept: 'application/json' }
  const jql = since ? `(${config.jql}) AND updated > "${since}" ORDER BY updated ASC` : `(${config.jql}) ORDER BY updated ASC`
  const out: ExternalIssue[] = []
  let token: string | undefined
  for (let i = 0; i < 20; i++) {
    const u = new URL(`${base}/rest/api/3/search/jql`)
    u.searchParams.set('jql', jql)
    u.searchParams.set('fields', 'summary,status,priority,duedate,updated')
    u.searchParams.set('maxResults', '100')
    if (token) u.searchParams.set('nextPageToken', token)
    const res = await fetch(u, { headers, signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`Jira HTTP ${res.status}`)
    const j = (await res.json()) as { issues: { id: string; key: string; fields: { summary: string; updated: string; duedate: string | null; priority?: { name: string }; status: { name: string; statusCategory: { key: string } } } }[]; nextPageToken?: string }
    for (const is of j.issues)
      out.push({ source: 'jira', id: is.id, key: is.key, title: is.fields.summary, description: '', status: jiraStatus(is.fields.status.statusCategory.key, is.fields.status.name), priority: jiraPriority(is.fields.priority?.name), due: is.fields.duedate, url: `${base}/browse/${is.key}`, updatedAt: is.fields.updated, estimate: null })
    token = j.nextPageToken
    if (!token) break
  }
  return out
}

export async function pushJiraIssue(config: { baseUrl: string }, auth: { email: string; apiToken: string }, key: string, t: { title: string; status: TaskStatus; due: string | null }) {
  const base = config.baseUrl.replace(/\/$/, '')
  const headers = { authorization: `Basic ${Buffer.from(`${auth.email}:${auth.apiToken}`).toString('base64')}`, accept: 'application/json', 'content-type': 'application/json' }
  const put = await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(key)}`, { method: 'PUT', headers, body: JSON.stringify({ fields: { summary: t.title, duedate: t.due } }), signal: AbortSignal.timeout(30_000) })
  if (!put.ok) throw new Error(`Jira HTTP ${put.status}`)
  // Move to a transition whose target status category matches.
  const wanted = t.status === 'done' || t.status === 'cancelled' ? 'done' : t.status === 'in_progress' || t.status === 'in_review' ? 'indeterminate' : 'new'
  const tr = await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { headers, signal: AbortSignal.timeout(30_000) })
  if (!tr.ok) return
  const list = (await tr.json()) as { transitions: { id: string; to: { statusCategory: { key: string } } }[] }
  const go = list.transitions.find((x) => x.to.statusCategory.key === wanted)
  if (go) await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { method: 'POST', headers, body: JSON.stringify({ transition: { id: go.id } }), signal: AbortSignal.timeout(30_000) })
}

/**
 * Upserts external issues into tasks. A task is updated from the issue only if
 * the issue changed after our last sync of it and the task was not edited
 * locally since then (local edits are pushed instead).
 */
export async function upsertIssuesAsTasks(c: Queryable, workspaceId: string, connectorId: string, issues: ExternalIssue[]) {
  let created = 0
  let updated = 0
  for (const is of issues) {
    const row = await maybeOne<{ id: string; synced_at: string | null; updated_at: string }>(
      c,
      `select id, synced_at::text, updated_at::text from tasks where workspace_id = $1 and external_source = $2 and external_id = $3`,
      [workspaceId, is.source, is.id],
    )
    if (!row) {
      const n = await maybeOne<{ key: number; pos: number }>(c, `select coalesce(max(key), 0) + 1 as key, coalesce(max(position), 0) + 1 as pos from tasks where workspace_id = $1`, [workspaceId])
      await c.query(
        `insert into tasks (workspace_id, key, title, description, status, priority, due_date, estimate, position, external_source, external_id, external_key, external_url, connector_id, external_updated_at, synced_at, completed_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now(), case when $5 = 'done' then now() end)`,
        [workspaceId, n!.key, is.title.slice(0, 200) || is.key, is.description.slice(0, 10_000), is.status, is.priority, is.due, is.estimate === null ? null : Math.min(100, Math.round(is.estimate)), n!.pos, is.source, is.id, is.key, is.url, connectorId, is.updatedAt],
      )
      created++
      continue
    }
    const locallyEdited = row.synced_at && row.updated_at > row.synced_at
    if (locallyEdited) continue // our newer edit wins; it is pushed by task.push
    await c.query(
      `update tasks set title = $2, status = $3, priority = $4, due_date = $5, external_updated_at = $6, external_url = $7, synced_at = now(), updated_at = now(),
         completed_at = case when $3 = 'done' and completed_at is null then now() when $3 <> 'done' then null else completed_at end
       where id = $1 and (external_updated_at is null or external_updated_at < $6::timestamptz)`,
      [row.id, is.title.slice(0, 200) || is.key, is.status, is.priority, is.due, is.updatedAt, is.url],
    )
    updated++
  }
  return { created, updated }
}

export const syncSecretSchemas = {
  linear: z.object({ apiKey: z.string().startsWith('lin_api_') }),
  jira: z.object({ email: z.string().email(), apiToken: z.string().min(8) }),
}

/** Tasks edited locally since their last sync (to push). */
export const pendingPushes = (c: Queryable, connectorId: string) =>
  many<{ id: string; title: string; status: TaskStatus; due_date: string | null; external_id: string; external_key: string; external_source: 'linear' | 'jira' }>(
    c,
    `select id, title, status, due_date::text, external_id, external_key, external_source from tasks where connector_id = $1 and external_id is not null and (synced_at is null or updated_at > synced_at)`,
    [connectorId],
  )
