import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { resetEnvCache } from '@/lib/env'
import { addComment, deleteComment, listComments, parseMentions, plainText } from '@/lib/services/comments'
import { assignToCycle, burndown, completeCycle, getCycle, saveCycle, startCycle, velocity } from '@/lib/services/cycles'
import { saveTask, scheduleTask } from '@/lib/services/tasks'
import { fetchJiraIssues, fetchLinearIssues, jiraStatus, linearStatus, pendingPushes, pushJiraIssue, pushLinearIssue, upsertIssuesAsTasks, type ExternalIssue } from '@/lib/sync/issues'
import { demo } from '../helpers'
import { startMockServer } from '../mock-server'

let mock: Awaited<ReturnType<typeof startMockServer>>
beforeAll(async () => {
  mock = await startMockServer()
  process.env.LINEAR_API_URL = `${mock.base}/linear/graphql`
  resetEnvCache()
})
afterAll(async () => {
  await mock.close()
  await closePool()
})

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

async function fresh(email: string) {
  return withOwner(async (c) => {
    const u = await createUser(c, { name: 'Casey Cycle', email, password: 'a-good-password-1' })
    return { userId: u, workspaceId: (await createWorkspace(c, u, `WS ${email}`)).id }
  })
}

async function addMember(workspaceId: string, email: string, name: string, role: 'editor' | 'viewer') {
  return withOwner(async (c) => {
    const u = await createUser(c, { name, email, password: 'a-good-password-1' })
    await c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, $3)`, [workspaceId, u, role])
    return { userId: u, workspaceId }
  })
}

describe('cycles', () => {
  it('computes capacity, burndown from completion dates, velocity and rolls unfinished work over', async () => {
    const t = await fresh('cycles.owner@test.example')
    const { cycle, next, ids } = await withTenant(t, async (c) => {
      const cycle = await saveCycle(c, t, { name: 'Cycle 1', startDate: day(-4), endDate: day(5), capacity: 8 })
      const next = await saveCycle(c, t, { name: 'Cycle 2', startDate: day(6), endDate: day(19) })
      const ids = [
        await saveTask(c, t, { title: 'Task A', status: 'done', estimate: 3 }),
        await saveTask(c, t, { title: 'Task B', status: 'in_progress', estimate: 5 }),
        await saveTask(c, t, { title: 'Task C', status: 'todo' }), // unestimated = 1 point
      ]
      await assignToCycle(c, ids, cycle)
      await c.query(`update tasks set completed_at = $2::date + interval '12 hours' where id = $1`, [ids[0], day(-2)])
      return { cycle, next, ids }
    })
    const row = await withTenant(t, (c) => getCycle(c, cycle))
    expect(row).toMatchObject({ status: 'active', tasks: 3, done: 1, points: 9, done_points: 3, capacity: 8 })
    expect(row!.points).toBeGreaterThan(row!.capacity!) // over capacity: the UI warns

    const b = await withTenant(t, (c) => burndown(c, row!))
    expect(b.total).toBe(9)
    expect(b.points).toHaveLength(10)
    expect(b.points[0]).toMatchObject({ ideal: 9, remaining: 9 })
    expect(b.points[2]!.remaining).toBe(6) // A done on day -2
    expect(b.points.at(-1)).toMatchObject({ ideal: 0, remaining: null }) // future days are not plotted

    // Only one active cycle at a time.
    await withTenant(t, (c) => startCycle(c, t, next))
    expect((await withTenant(t, (c) => getCycle(c, cycle)))!.status).toBe('planned')
    await withTenant(t, (c) => startCycle(c, t, cycle))

    const rolled = await withTenant(t, (c) => completeCycle(c, t, cycle, next))
    expect(rolled).toBe(2)
    const moved = await withTenant(t, (c) => c.query<{ id: string; cycle_id: string }>(`select id, cycle_id from tasks order by key`))
    expect(moved.rows.map((r) => r.cycle_id)).toEqual([cycle, next, next])
    const v = await withTenant(t, (c) => velocity(c))
    expect(v[0]).toMatchObject({ name: 'Cycle 1', done_points: 3 })
    expect(ids).toHaveLength(3)
  })

  it('rejects an end date before the start and hides cycles from other workspaces', async () => {
    const a = await fresh('cycles.a@test.example')
    const b = await fresh('cycles.b@test.example')
    await expect(withTenant(a, (c) => saveCycle(c, a, { name: 'Bad', startDate: day(5), endDate: day(1) }))).rejects.toThrow()
    const id = await withTenant(a, (c) => saveCycle(c, a, { name: 'Private', startDate: day(0), endDate: day(10) }))
    expect(await withTenant(b, (c) => getCycle(c, id))).toBeNull()
    const upd = await withTenant(b, (c) => c.query(`update cycles set name = 'x' where id = $1`, [id]))
    expect(upd.rowCount).toBe(0)
  })
})

describe('roadmap scheduling', () => {
  it('moves a task on the timeline and validates the range', async () => {
    const t = await fresh('roadmap.owner@test.example')
    const id = await withTenant(t, (c) => saveTask(c, t, { title: 'Plan me' }))
    await withTenant(t, (c) => scheduleTask(c, t, id, day(1), day(4)))
    const r = await withTenant(t, (c) => maybeOne<{ s: string; d: string }>(c, `select start_date::text s, due_date::text d from tasks where id = $1`, [id]))
    expect(r).toEqual({ s: day(1), d: day(4) })
    await expect(withTenant(t, (c) => scheduleTask(c, t, id, day(5), day(2)))).rejects.toThrow(/before/)
    await expect(withTenant(t, (c) => scheduleTask(c, t, id, 'tomorrow', null))).rejects.toThrow()
  })
})

describe('comments and @mentions', () => {
  it('notifies mentioned members (never outsiders or the author) and lets viewers comment', async () => {
    const owner = await fresh('comments.owner@test.example')
    const editor = await addMember(owner.workspaceId, 'comments.editor@test.example', 'Erin Editor', 'editor')
    const viewer = await addMember(owner.workspaceId, 'comments.viewer@test.example', 'Victor Viewer', 'viewer')
    const outsider = await fresh('comments.outsider@test.example')
    const task = await withTenant(owner, (c) => saveTask(c, owner, { title: 'Discuss me', assigneeId: editor.userId }))

    const body = `@[Erin Editor](${editor.userId}) and @[Mallory](${outsider.userId}) and me @[Casey Cycle](${owner.userId}) - thoughts?`
    expect(parseMentions(body)).toHaveLength(3)
    expect(plainText(body)).toBe('@Erin Editor and @Mallory and me @Casey Cycle - thoughts?')
    const id = await withTenant(owner, (c) => addComment(c, owner, 'task', task, body))
    const stored = await withTenant(owner, (c) => maybeOne<{ mentions: string[] }>(c, `select mentions from comments where id = $1`, [id]))
    expect(stored!.mentions.sort()).toEqual([editor.userId, owner.userId].sort()) // outsider filtered out (not a member)

    const notes = await withOwner((c) => c.query<{ user_id: string; kind: string }>(`select user_id, kind from notifications where workspace_id = $1 and kind like 'comment.%'`, [owner.workspaceId]))
    expect(notes.rows).toEqual([{ user_id: editor.userId, kind: 'comment.mention' }])
    const leak = await withOwner((c) => c.query(`select 1 from notifications where user_id = $1 and kind like 'comment.%'`, [outsider.userId]))
    expect(leak.rowCount).toBe(0)

    // Viewer can reply; earlier participants (owner) and the assignee hear about it.
    await withTenant(viewer, (c) => addComment(c, viewer, 'task', task, 'Looks good to me'))
    const replies = await withOwner((c) => c.query<{ user_id: string }>(`select user_id from notifications where workspace_id = $1 and kind = 'comment.reply' order by user_id`, [owner.workspaceId]))
    expect(replies.rows.map((r) => r.user_id).sort()).toEqual([owner.userId, editor.userId].sort())
    expect((await withTenant(viewer, (c) => listComments(c, 'task', task))).length).toBe(2)
  })

  it('only the author (or an admin) can delete, and other tenants see nothing', async () => {
    const owner = await fresh('comments2.owner@test.example')
    const editor = await addMember(owner.workspaceId, 'comments2.editor@test.example', 'Eli Editor', 'editor')
    const other = await fresh('comments2.other@test.example')
    const task = await withTenant(owner, (c) => saveTask(c, owner, { title: 'Thread' }))
    const mine = await withTenant(editor, (c) => addComment(c, editor, 'task', task, 'Editor note'))
    const theirs = await withTenant(owner, (c) => addComment(c, owner, 'task', task, 'Owner note'))
    await expect(withTenant(editor, (c) => deleteComment(c, theirs))).rejects.toThrow(/own comments/)
    await withTenant(owner, (c) => deleteComment(c, mine)) // admin moderation
    expect(await withTenant(other, (c) => listComments(c, 'task', task))).toEqual([])
    await expect(withTenant(other, (c) => addComment(c, other, 'task', task, 'hi'))).rejects.toThrow()
    // Authors cannot be spoofed.
    await expect(withTenant(editor, (c) => c.query(`insert into comments (workspace_id, target, target_id, author_id, body) values ($1, 'task', $2, $3, 'spoof')`, [owner.workspaceId, task, owner.userId]))).rejects.toThrow()
  })
})

describe('two-way Linear / Jira sync', () => {
  const issue = (over: Partial<ExternalIssue> = {}): ExternalIssue => ({ source: 'linear', id: 'lin-1', key: 'ENG-1', title: 'Imported', description: '', status: 'todo', priority: 'high', due: null, url: 'https://linear.app/x/issue/ENG-1', updatedAt: '2026-11-01T00:00:00Z', estimate: 3, ...over })

  it('maps workflow categories, not names', () => {
    expect(['backlog', 'unstarted', 'started', 'completed', 'canceled'].map(linearStatus)).toEqual(['backlog', 'todo', 'in_progress', 'done', 'cancelled'])
    expect(jiraStatus('new', 'To Do')).toBe('todo')
    expect(jiraStatus('new', 'Backlog')).toBe('backlog')
    expect(jiraStatus('indeterminate', 'Code Review')).toBe('in_review')
    expect(jiraStatus('indeterminate', 'Doing')).toBe('in_progress')
    expect(jiraStatus('done', 'Shipped')).toBe('done')
  })

  it('creates, updates newer issues, and keeps local edits for pushing', async () => {
    const t = await fresh('sync.owner@test.example')
    const conn = await withTenant(t, async (c) => (await c.query<{ id: string }>(`insert into connectors (workspace_id, kind, name, config) values ($1, 'linear', 'Linear', '{"syncTasks":true}') returning id`, [t.workspaceId])).rows[0]!.id)
    expect(await withTenant(t, (c) => upsertIssuesAsTasks(c, t.workspaceId, conn, [issue()]))).toEqual({ created: 1, updated: 0 })
    // Re-sync with the same issue is a no-op (not newer)
    await withTenant(t, (c) => upsertIssuesAsTasks(c, t.workspaceId, conn, [issue()]))
    let row = await withTenant(t, (c) => maybeOne<{ title: string; status: string; external_key: string; estimate: number }>(c, `select title, status, external_key, estimate from tasks`))
    expect(row).toMatchObject({ title: 'Imported', status: 'todo', external_key: 'ENG-1', estimate: 3 })

    await withTenant(t, (c) => upsertIssuesAsTasks(c, t.workspaceId, conn, [issue({ title: 'Renamed upstream', status: 'done', updatedAt: '2026-11-02T00:00:00Z' })]))
    row = await withTenant(t, (c) => maybeOne(c, `select title, status, external_key, estimate from tasks`))
    expect(row).toMatchObject({ title: 'Renamed upstream', status: 'done' })
    expect(await withTenant(t, (c) => pendingPushes(c, conn))).toEqual([])

    // Local edit: the next pull must not overwrite it, and it is queued for push.
    await new Promise((r) => setTimeout(r, 20))
    await withTenant(t, (c) => c.query(`update tasks set title = 'Edited in Productlore', status = 'in_progress', updated_at = now()`))
    await withTenant(t, (c) => upsertIssuesAsTasks(c, t.workspaceId, conn, [issue({ title: 'Upstream again', updatedAt: '2026-11-03T00:00:00Z' })]))
    row = await withTenant(t, (c) => maybeOne(c, `select title, status, external_key, estimate from tasks`))
    expect(row).toMatchObject({ title: 'Edited in Productlore', status: 'in_progress' })
    const push = await withTenant(t, (c) => pendingPushes(c, conn))
    expect(push).toMatchObject([{ title: 'Edited in Productlore', status: 'in_progress', external_id: 'lin-1' }])
  })

  it('talks to Linear GraphQL and Jira REST', async () => {
    mock.on('POST /linear/graphql', (req) => {
      const q = String((req.json as { query: string }).query)
      if (q.includes('issues(')) return { json: { data: { issues: { nodes: [{ id: 'lin-9', identifier: 'ENG-9', title: 'Sync me', description: null, url: 'u', updatedAt: '2026-11-05T00:00:00Z', dueDate: '2026-12-01', priority: 1, estimate: 2, state: { type: 'started' } }], pageInfo: { hasNextPage: false, endCursor: null } } } } }
      if (q.includes('team {')) return { json: { data: { issue: { team: { states: { nodes: [{ id: 's-done', type: 'completed', position: 1 }, { id: 's-wip', type: 'started', position: 0 }] } } } } } }
      return { json: { data: { issueUpdate: { success: true } } } }
    })
    const lin = await fetchLinearIssues({ teamKeys: ['ENG'] }, 'lin_api_x', null)
    expect(lin[0]).toMatchObject({ key: 'ENG-9', status: 'in_progress', priority: 'urgent', due: '2026-12-01' })
    mock.reset()
    await pushLinearIssue('lin_api_x', 'lin-9', { title: 'Done now', status: 'done', due: null })
    const upd = mock.requests.find((r) => String((r.json as { query: string }).query).includes('issueUpdate'))
    expect((upd!.json as { variables: { input: Record<string, unknown> } }).variables.input).toEqual({ title: 'Done now', dueDate: null, stateId: 's-done' })

    mock.on('GET /jira/rest/api/3/search/jql', () => ({ json: { issues: [{ id: '100', key: 'PAY-7', fields: { summary: 'Retry logic', updated: '2026-11-05T00:00:00.000+0000', duedate: null, priority: { name: 'High' }, status: { name: 'In Review', statusCategory: { key: 'indeterminate' } } } }] } }))
    const jira = await fetchJiraIssues({ baseUrl: `${mock.base}/jira`, jql: 'project = PAY' }, { email: 'a@b.example', apiToken: 'token-123' }, null)
    expect(jira[0]).toMatchObject({ key: 'PAY-7', status: 'in_review', priority: 'high', url: `${mock.base}/jira/browse/PAY-7` })
    mock.on('PUT /jira/rest/api/3/issue/PAY-7', () => ({ status: 204, text: '' }))
    mock.on('GET /jira/rest/api/3/issue/PAY-7/transitions', () => ({ json: { transitions: [{ id: '11', to: { statusCategory: { key: 'new' } } }, { id: '31', to: { statusCategory: { key: 'done' } } }] } }))
    mock.on('POST /jira/rest/api/3/issue/PAY-7/transitions', () => ({ status: 204, text: '' }))
    mock.reset()
    await pushJiraIssue({ baseUrl: `${mock.base}/jira` }, { email: 'a@b.example', apiToken: 'token-123' }, 'PAY-7', { title: 'Retry logic v2', status: 'done', due: '2026-12-24' })
    expect(mock.calls('/jira/rest/api/3/issue/PAY-7')[0]!.json).toEqual({ fields: { summary: 'Retry logic v2', duedate: '2026-12-24' } })
    expect(mock.calls('/jira/rest/api/3/issue/PAY-7/transitions').find((r) => r.method === 'POST')!.json).toEqual({ transition: { id: '31' } })
  })
})

describe('demo planning seed', () => {
  it('each demo has a completed, an active and a planned cycle with a burndown', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.owner }
    const r = await withTenant(ctx, (c) => c.query<{ status: string; n: number }>(`select status, count(*)::int n from cycles group by status order by status`))
    expect(Object.fromEntries(r.rows.map((x) => [x.status, x.n]))).toMatchObject({ active: 1, completed: 2, planned: 1 })
    const v = await withTenant(ctx, (c) => velocity(c))
    expect(v.every((x) => x.done_points > 0)).toBe(true)
    const comments = await withTenant(ctx, (c) => c.query(`select 1 from comments`))
    expect(comments.rowCount).toBeGreaterThan(0)
  })
})
