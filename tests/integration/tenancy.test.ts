import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { afterAll, describe, expect, it } from 'vitest'
import { closePool, maybeOne, withOwner, withTenant, withWorker } from '@/lib/db'
import { saveDecision } from '@/lib/services/records'
import { demo, expectDenied } from '../helpers'

afterAll(() => closePool())

describe('DB-level tenant isolation (RLS)', () => {
  it('a member sees only their own workspace data', async () => {
    const d = await demo()
    const saas = await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query<{ n: number }>(`select count(*)::int as n from decisions`))
    const sandbox = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => c.query<{ n: number }>(`select count(*)::int as n from decisions`))
    expect(saas.rows[0]!.n).toBeGreaterThan(0)
    expect(sandbox.rows[0]!.n).toBe(0)
  })

  it('queries without a workspace filter still cannot read other tenants (even by id)', async () => {
    const d = await demo()
    const aSaasDoc = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from documents where workspace_id = $1 limit 1`, [d.saas]))
    const seen = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => c.query(`select * from documents where id = $1`, [aSaasDoc!.id]))
    expect(seen.rowCount).toBe(0)
    const chunks = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => c.query(`select count(*)::int as n from chunks`))
    expect(chunks.rows[0].n).toBe(0)
  })

  it('a user cannot assume a workspace they are not a member of by setting app.workspace_id', async () => {
    const d = await demo()
    const r = await withTenant({ workspaceId: d.saas, userId: d.outsider }, (c) => c.query(`select count(*)::int as n from decisions`))
    expect(r.rows[0].n).toBe(0)
    await expectDenied(
      withTenant({ workspaceId: d.saas, userId: d.outsider }, (c) => c.query(`insert into product_areas (workspace_id, name, slug) values ($1, 'x', 'x')`, [d.saas])),
    )
  })

  it('rejects writes into another tenant', async () => {
    const d = await demo()
    await expectDenied(
      withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) =>
        c.query(`insert into decisions (workspace_id, title) values ($1, 'Smuggled decision')`, [d.saas]),
      ),
    )
  })

  it('updates and deletes against other tenants affect zero rows', async () => {
    const d = await demo()
    const r = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, async (c) => {
      const u = await c.query(`update decisions set title = 'pwned'`)
      const del = await c.query(`delete from assumptions`)
      return [u.rowCount, del.rowCount]
    })
    expect(r).toEqual([0, 0])
  })

  it('composite foreign keys block cross-tenant references', async () => {
    const d = await demo()
    const saasAssumption = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from assumptions where workspace_id = $1 limit 1`, [d.saas]))
    await expect(
      withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => saveDecision(c, { workspaceId: d.sandbox, userId: d.outsider }, { title: 'Link attempt', assumptionIds: [saasAssumption!.id] })),
    ).rejects.toMatchObject({ code: '23503' })
  })

  it('password hashes are not readable by tenant roles', async () => {
    const d = await demo()
    await expectDenied(withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`select password_hash from users`)))
    const r = await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`select id, email from users`))
    expect(r.rows.map((u) => u.email)).not.toContain('sam@sandbox.example')
  })

  it('connector secrets are not readable by request-scoped code', async () => {
    const d = await demo()
    await expectDenied(withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`select secret_ciphertext from connectors`)))
  })

  it('sessions and auth throttling are inaccessible to tenant roles', async () => {
    const d = await demo()
    await expectDenied(withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`select * from sessions`)))
  })

  it('worker transactions are scoped to exactly one workspace', async () => {
    const d = await demo()
    const r = await withWorker(d.sandbox, (c) => c.query(`select count(*)::int as n from decisions`))
    expect(r.rows[0].n).toBe(0)
  })

  it('notifications are private to their recipient', async () => {
    const d = await demo()
    const forRaj = await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) => c.query(`select count(*)::int as n from notifications`))
    const all = await withOwner((c) => c.query(`select count(*)::int as n from notifications where workspace_id = $1 and user_id = $2`, [d.saas, d.editor]))
    expect(forRaj.rows[0].n).toBe(all.rows[0].n)
    const viewerRows = await withTenant({ workspaceId: d.saas, userId: d.viewer }, (c) => c.query(`select count(*)::int as n from notifications where user_id <> $1`, [d.viewer]))
    expect(viewerRows.rows[0].n).toBe(0)
  })
})

describe('roles', () => {
  it('viewers can read but not write', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.viewer }
    const r = await withTenant(ctx, (c) => c.query(`select count(*)::int as n from decisions`))
    expect(r.rows[0].n).toBeGreaterThan(0)
    await expectDenied(withTenant(ctx, (c) => saveDecision(c, ctx, { title: 'Viewer decision' })))
  })

  it('editors can write decisions but cannot manage members or connectors', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.editor }
    const id = await withTenant(ctx, (c) => saveDecision(c, ctx, { title: 'Editor test decision' }))
    expect(id).toBeTruthy()
    await withTenant(ctx, (c) => c.query(`delete from decisions where id = $1`, [id]))
    await expectDenied(withTenant(ctx, (c) => c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, 'viewer')`, [d.saas, d.outsider])))
    await expectDenied(withTenant(ctx, (c) => c.query(`insert into connectors (workspace_id, kind, name) values ($1, 'slack', 'x')`, [d.saas])))
    const upd = await withTenant(ctx, (c) => c.query(`update memberships set role = 'owner' where user_id = $1`, [d.editor]))
    expect(upd.rowCount).toBe(0)
  })

  it('admins cannot grant owner; owners cannot remove the last owner', async () => {
    const d = await demo()
    // Promote the editor to admin (as owner), then verify the admin cannot make himself owner.
    await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`update memberships set role = 'admin' where user_id = $1 and workspace_id = $2`, [d.editor, d.saas]))
    try {
      await expectDenied(withTenant({ workspaceId: d.saas, userId: d.editor }, (c) => c.query(`update memberships set role = 'owner' where user_id = $1 and workspace_id = $2`, [d.editor, d.saas])))
    } finally {
      await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`update memberships set role = 'editor' where user_id = $1 and workspace_id = $2`, [d.editor, d.saas]))
    }
    // The last owner cannot step down. (Demo workspaces have co-owners, such as
    // the shared explore account, so this uses a workspace with a single owner.)
    const solo = await withOwner(async (c) => {
      const u = await createUser(c, { name: 'Solo Owner', email: 'solo.owner@test.example', password: 'a-good-password-1' })
      return { userId: u, workspaceId: (await createWorkspace(c, u, 'Solo owner workspace')).id }
    })
    await expect(withTenant(solo, (c) => c.query(`update memberships set role = 'admin' where user_id = $1 and workspace_id = $2`, [solo.userId, solo.workspaceId]))).rejects.toMatchObject({ code: '23514' })
  })

  it('audit log is append-only and actor-bound', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.editor }
    await expectDenied(withTenant(ctx, (c) => c.query(`insert into audit_events (workspace_id, actor_id, action, entity) values ($1, $2, 'forged', 'x')`, [d.saas, d.owner])))
    const del = await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`delete from audit_events`).catch((e) => e))
    expect((del as { code?: string }).code).toBe('42501')
  })
})
