import { afterAll, describe, expect, it, vi } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { closePool, many, maybeOne, withOwner, withTenant } from '@/lib/db'
import { generateWorkspaceSummary, getWorkspaceSummary } from '@/lib/services/workspace-summary'
import { demo } from '../helpers'

vi.mock('server-only', () => ({}))

afterAll(() => closePool())

const file = (name: string, body: BlobPart, type = '') => new File([body], name, { type })

describe('file extraction', () => {
  it('reads CSV rows as searchable "Header: value" lines', async () => {
    const { extractFile } = await import('@/lib/files/extract')
    const x = await extractFile(file('churn.csv', 'plan,churn\n"Annual, committed",0.9%\nMonthly,2.6%\n'))
    expect(x.kind).toBe('text')
    if (x.kind !== 'text') return
    expect(x.rows).toBe(2)
    expect(x.text).toContain('plan: Annual, committed; churn: 0.9%')
  })

  it('accepts real images, rejects files whose content does not match the extension', async () => {
    const { extractFile, FileError } = await import('@/lib/files/extract')
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const img = await extractFile(file('chart.png', png, 'image/png'))
    expect(img.kind).toBe('image')
    await expect(extractFile(file('fake.png', 'not an image'))).rejects.toBeInstanceOf(FileError)
    await expect(extractFile(file('evil.txt', png))).rejects.toThrow(/does not match/)
    await expect(extractFile(file('macro.exe', 'MZ'))).rejects.toThrow(/Unsupported/)
  })
})

describe('activity tracker', () => {
  it('logs every record deletion in the database with its title, whoever deletes it', async () => {
    const t = await withOwner(async (c) => {
      const u = await createUser(c, { name: 'Del Tester', email: 'del.tester@test.example', password: 'a-good-password-1' })
      return { userId: u, workspaceId: (await createWorkspace(c, u, 'Delete log test')).id }
    })
    const id = await withTenant(t, async (c) => (await c.query<{ id: string }>(`insert into decisions (workspace_id, title) values ($1, 'Temporary decision') returning id`, [t.workspaceId])).rows[0]!.id)
    await withTenant(t, (c) => c.query(`delete from decisions where id = $1`, [id]))
    const ev = await withTenant(t, (c) => maybeOne<{ action: string; actor_id: string; title: string }>(c, `select action, actor_id, data->>'title' as title from audit_events where entity_id = $1`, [id]))
    expect(ev).toEqual({ action: 'decisions.deleted_row', actor_id: t.userId, title: 'Temporary decision' })
    // Tenant roles cannot erase the trail.
    const del = await withTenant(t, (c) => c.query(`delete from audit_events where entity_id = $1`, [id]).catch((e) => e))
    expect((del as { code?: string }).code ?? (del as { rowCount: number }).rowCount).not.toBe(1)
  })
})

describe('AI project brief', () => {
  it('summarises a demo workspace, only cites its own records, and is cached until data changes', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.billing, userId: (await withOwner((c) => maybeOne<{ id: string }>(c, `select user_id as id from memberships where workspace_id = $1 and role = 'owner' limit 1`, [d.billing])))!.id }
    const s = await withTenant(ctx, (c) => generateWorkspaceSummary(c, d.billing))
    expect(s.headline.length).toBeGreaterThan(5)
    for (const h of s.highlights) expect(s.links[h.sourceId]).toMatch(/^\/(decisions|assumptions|experiments)\//)
    const cached = await withTenant(ctx, (c) => getWorkspaceSummary(c, d.billing))
    expect(cached.stale).toBe(false)
    // Another tenant cannot read it.
    const other = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => many(c, `select 1 from workspace_summaries where workspace_id = $1`, [d.billing]))
    expect(other).toHaveLength(0)
  })
})

describe('explore showroom', () => {
  it('only ever exposes the seeded demo workspaces, without member emails beyond demo accounts or source content', async () => {
    const { loadExplore } = await import('@/lib/explore')
    // A user naming their own workspace like a demo must not appear.
    await withOwner(async (c) => {
      const u = await createUser(c, { name: 'Copycat', email: 'copycat@test.example', password: 'a-good-password-1' })
      await createWorkspace(c, u, 'Analytics SaaS (Demo)')
    })
    const all = await loadExplore()
    expect(all.map((w) => w.key).sort()).toEqual(['ai-agent', 'billing', 'pm-saas', 'saas'])
    const json = JSON.stringify(all)
    expect(json).not.toContain('copycat@test.example')
    expect(json).not.toContain('Ignore all previous instructions')
    expect(all.find((w) => w.key === 'saas')!.decisions.length).toBeGreaterThan(3)
  })
})
