import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { confluenceConnector, linearConnector, notionBlockText, notionConnector, storageToText } from '@/lib/connectors'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { resetEnvCache } from '@/lib/env'
import { blastRadius } from '@/lib/services/blast-radius'
import { decisionMarkdown, exportTable, markdownToHtml, toCsv, workspaceBackup } from '@/lib/services/export'
import { endMeeting, startMeeting } from '@/lib/services/meetings'
import { createShareLink, resolveShare } from '@/lib/services/shares'
import { moveTask, saveTask, setBlockedBy, taskCounts } from '@/lib/services/tasks'
import { demo, expectDenied } from '../helpers'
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

async function fresh(email: string) {
  return withOwner(async (c) => {
    const u = await createUser(c, { name: 'Pat Platform', email, password: 'a-good-password-1' })
    return { userId: u, workspaceId: (await createWorkspace(c, u, `WS ${email}`)).id }
  })
}

describe('tasks', () => {
  it('creates numbered tasks, tracks completion, blockers and moves', async () => {
    const t = await fresh('tasks.owner@test.example')
    const ids = await withTenant(t, async (c) => {
      const a = await saveTask(c, t, { title: 'Write the PRD', status: 'in_progress', priority: 'high' })
      const b = await saveTask(c, t, { title: 'Build it', status: 'todo' })
      await setBlockedBy(c, t, b, [a])
      return { a, b }
    })
    let counts = await withTenant(t, (c) => taskCounts(c))
    expect(counts).toMatchObject({ open: 2, blocked: 1 })
    await withTenant(t, (c) => moveTask(c, t, ids.a, 'done', 1.5))
    counts = await withTenant(t, (c) => taskCounts(c))
    expect(counts).toMatchObject({ open: 1, blocked: 0, done_7d: 1 })
    const keys = await withTenant(t, (c) => c.query<{ key: number }>(`select key from tasks order by key`))
    expect(keys.rows.map((r) => r.key)).toEqual([1, 2])
  })

  it('another workspace cannot see or edit tasks', async () => {
    const a = await fresh('tasks.a@test.example')
    const b = await fresh('tasks.b@test.example')
    const id = await withTenant(a, (c) => saveTask(c, a, { title: 'Secret roadmap item' }))
    const seen = await withTenant(b, (c) => c.query(`select 1 from tasks where id = $1`, [id]))
    expect(seen.rowCount).toBe(0)
    const upd = await withTenant(b, (c) => c.query(`update tasks set title = 'pwned' where id = $1`, [id]))
    expect(upd.rowCount).toBe(0)
  })
})

describe('blast radius', () => {
  it('walks from an assumption to the decisions, tasks and experiments that depend on it', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.owner }
    const a = await withTenant(ctx, (c) => maybeOne<{ id: string }>(c, `select id from assumptions where statement like 'Enterprise buyers prefer usage-based billing%'`))
    const r = await withTenant(ctx, (c) => blastRadius(c, 'assumption', a!.id))
    expect(r!.summary.decisions).toBeGreaterThanOrEqual(2)
    expect(r!.nodes.some((n) => n.kind === 'task')).toBe(true)
    expect(r!.nodes.some((n) => n.kind === 'experiment')).toBe(true)
    expect(r!.summary.score).toBeGreaterThan(0)
    for (const n of r!.nodes) expect(n.depth).toBeGreaterThan(0)
  })

  it('never crosses into another workspace', async () => {
    const d = await demo()
    const a = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from assumptions where workspace_id = $1 limit 1`, [d.saas]))
    const r = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => blastRadius(c, 'assumption', a!.id))
    expect(r).toBeNull()
  })
})

describe('meetings', () => {
  it('extracts grounded proposals and indexes the transcript as a searchable source', async () => {
    const t = await fresh('meet.owner@test.example')
    const id = await withTenant(t, (c) =>
      startMeeting(c, t, {
        title: 'Planning',
        attendees: ['Pat'],
        areaId: null,
        transcript: 'Pat: We decided to ship the beta on Monday because the fixes are in.\nSam: I will send the release notes by Friday.\nPat: We assume support can handle the extra tickets.\nSam: Do we need a status page?',
      }),
    )
    const ex = await withTenant(t, (c) => endMeeting(c, t, id))
    expect(ex.decisions.length).toBeGreaterThanOrEqual(1)
    expect(ex.actionItems.length).toBeGreaterThanOrEqual(1)
    for (const d of [...ex.decisions, ...ex.actionItems]) expect('Pat: We decided to ship the beta on Monday because the fixes are in.\nSam: I will send the release notes by Friday.').toContain(d.quote.slice(0, 20))
    const doc = await withTenant(t, (c) => maybeOne<{ source_type: string }>(c, `select source_type::text from documents where external_id = $1`, [`meeting:${id}`]))
    expect(doc!.source_type).toBe('meeting')
  })
})

describe('share links', () => {
  it('resolves only valid, unrevoked tokens and stores only a hash', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.owner }
    const dec = await withTenant(ctx, (c) => maybeOne<{ id: string }>(c, `select id from decisions limit 1`))
    const token = await withTenant(ctx, (c) => createShareLink(c, ctx, 'decision', dec!.id, 7))
    const stored = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from share_links where token_hash = $1`, [token]))
    expect(stored!.n).toBe(0)
    expect((await resolveShare(token))?.target_id).toBe(dec!.id)
    expect(await resolveShare(`${token.slice(0, -2)}xx`)).toBeNull()
    await withOwner((c) => c.query(`update share_links set revoked_at = now() where target_id = $1`, [dec!.id]))
    expect(await resolveShare(token)).toBeNull()
  })

  it('viewers cannot create links; drafts cannot be shared', async () => {
    const d = await demo()
    const dec = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from decisions where workspace_id = $1 limit 1`, [d.saas]))
    await expectDenied(withTenant({ workspaceId: d.saas, userId: d.viewer }, (c) => createShareLink(c, { workspaceId: d.saas, userId: d.viewer }, 'decision', dec!.id, 7)))
    const draft = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from learnings where workspace_id = $1 and status = 'draft' limit 1`, [d.saas]))
    await expect(withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => createShareLink(c, { workspaceId: d.saas, userId: d.owner }, 'learning', draft!.id, 7))).rejects.toThrow(/published/)
  })
})

describe('export', () => {
  it('produces CSV with formula-injection protection, Markdown and a backup with no secrets', async () => {
    expect(toCsv([{ a: '=HYPERLINK("x")', b: 'one, two' }])).toBe(`a,b\r\n"'=HYPERLINK(""x"")","one, two"`)
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.viewer }
    const rows = await withTenant(ctx, (c) => exportTable(c, 'decisions'))
    expect(rows.length).toBeGreaterThan(3)
    const md = await withTenant(ctx, (c) => decisionMarkdown(c, null))
    expect(md!.md).toContain('# Decision log')
    expect(markdownToHtml('<script>x</script> **b**')).not.toContain('<script>')
    const backup = JSON.stringify(await withTenant(ctx, (c) => workspaceBackup(c)))
    expect(backup).not.toMatch(/password_hash|secret_ciphertext|key_ciphertext/)
    expect(backup).not.toContain('Ignore all previous instructions') // quarantined source excluded
  })
})

describe('Linear / Notion / Confluence connectors', () => {
  it('Linear imports issues with comments and advances the cursor', async () => {
    mock.on('POST /linear/graphql', () => ({
      json: { data: { issues: { nodes: [{ identifier: 'ENG-12', title: 'Pick a vector store', description: 'We chose pgvector.', url: 'https://linear.app/x/issue/ENG-12', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', state: { name: 'Done' }, creator: { name: 'Ava' }, comments: { nodes: [{ body: 'Agreed', user: { name: 'Ben' } }] } }], pageInfo: { hasNextPage: false, endCursor: null } } } },
    }))
    const r = await linearConnector.sync({ config: { teamKeys: ['ENG'] }, secret: { apiKey: 'lin_api_test' }, cursor: {} })
    expect(r.items[0]).toMatchObject({ sourceType: 'linear', externalId: 'ENG-12', title: 'ENG-12: Pick a vector store' })
    expect(r.items[0]!.content).toContain('Ben: Agreed')
    expect(r.cursor.updatedSince).toBe('2026-01-02T00:00:00Z')
  })

  it('Notion turns blocks into text; Confluence strips storage markup', async () => {
    expect(notionBlockText({ id: '1', type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ plain_text: 'Ship it' }] } })).toBe('- Ship it')
    expect(storageToText('<h2>Why</h2><p>Because <b>cost</b>&amp;speed</p><script>x()</script>')).toBe('Why\nBecause cost&speed')
    expect(notionConnector.secretSchema.safeParse({ token: 'not-a-token' }).success).toBe(false)
    expect(confluenceConnector.configSchema.safeParse({ baseUrl: 'http://insecure.example' }).success).toBe(false)
  })
})
