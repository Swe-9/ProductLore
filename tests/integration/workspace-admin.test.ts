import { afterAll, describe, expect, it } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { describeDevice, recordSignIn } from '@/lib/services/account-events'
import { expectDenied } from '../helpers'

afterAll(() => closePool())

async function freshWorkspace(email: string) {
  return withOwner(async (c) => {
    const userId = await createUser(c, { name: 'Taylor Admin', email, password: 'a-good-password-1' })
    const ws = await createWorkspace(c, userId, `WS ${email}`)
    return { userId, workspaceId: ws.id }
  })
}

describe('sign-in notifications', () => {
  it('sends a welcome once and a sign-in notice on every login, pruning old notices', async () => {
    const t = await freshWorkspace('signin.user@test.example')
    for (let i = 0; i < 8; i++) await withOwner((c) => recordSignIn(c, t.userId, { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', ip: '10.1.2.3' }))
    const r = await withTenant(t, (c) =>
      maybeOne<{ welcome: number; signins: number; body: string }>(
        c,
        `select (select count(*)::int from notifications where kind = 'account.welcome') as welcome,
                (select count(*)::int from notifications where kind = 'account.signin') as signins,
                (select body from notifications where kind = 'account.signin' order by created_at desc limit 1) as body`,
      ),
    )
    expect(r!.welcome).toBe(1)
    expect(r!.signins).toBe(5)
    expect(r!.body).toContain('Chrome on macOS')
    expect(r!.body).toContain('IP 10.1.2.3')
  })

  it('summarises user agents without trusting them', () => {
    expect(describeDevice(null)).toBe('an unknown device')
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Safari/604.1')).toBe('Safari on iOS')
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0) Firefox/131.0')).toBe('Firefox on Windows')
  })
})

describe('workspace management', () => {
  it('admins can rename the workspace and store details, viewers cannot', async () => {
    const t = await freshWorkspace('rename.owner@test.example')
    await withTenant(t, (c) => c.query(`update workspaces set name = 'Renamed', settings = settings || '{"product":"Checkout"}' where id = $1`, [t.workspaceId]))
    const ws = await withOwner((c) => maybeOne<{ name: string; product: string }>(c, `select name, settings->>'product' as product from workspaces where id = $1`, [t.workspaceId]))
    expect(ws).toEqual({ name: 'Renamed', product: 'Checkout' })

    const viewer = await withOwner(async (c) => {
      const id = await createUser(c, { name: 'Vic Viewer', email: 'rename.viewer@test.example', password: 'a-good-password-1' })
      await c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, 'viewer')`, [t.workspaceId, id])
      return id
    })
    const r = await withTenant({ workspaceId: t.workspaceId, userId: viewer }, (c) => c.query(`update workspaces set name = 'Hijacked' where id = $1`, [t.workspaceId]))
    expect(r.rowCount).toBe(0)
  })

  it('tenant roles can never delete a workspace directly; only the owner flow (privileged) can', async () => {
    const t = await freshWorkspace('delete.owner@test.example')
    await expectDenied(withTenant(t, (c) => c.query(`delete from workspaces where id = $1`, [t.workspaceId])))
    await withOwner((c) => c.query(`delete from workspaces where id = $1`, [t.workspaceId]))
    const gone = await withOwner((c) => maybeOne(c, `select 1 from workspaces where id = $1`, [t.workspaceId]))
    expect(gone).toBeNull()
    const orphans = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from memberships where workspace_id = $1`, [t.workspaceId]))
    expect(orphans!.n).toBe(0)
  })

  it('deleting a product area keeps its records as unassigned', async () => {
    const t = await freshWorkspace('area.owner@test.example')
    const ids = await withTenant(t, async (c) => {
      const a = await c.query<{ id: string }>(`insert into product_areas (workspace_id, name, slug) values ($1, 'Temp', 'temp') returning id`, [t.workspaceId])
      const d = await c.query<{ id: string }>(`insert into decisions (workspace_id, title, area_id) values ($1, 'Keep me', $2) returning id`, [t.workspaceId, a.rows[0]!.id])
      return { area: a.rows[0]!.id, decision: d.rows[0]!.id }
    })
    await withTenant(t, (c) => c.query(`delete from product_areas where id = $1`, [ids.area]))
    const d = await withTenant(t, (c) => maybeOne<{ title: string; area_id: string | null }>(c, `select title, area_id from decisions where id = $1`, [ids.decision]))
    expect(d).toEqual({ title: 'Keep me', area_id: null })
  })
})
