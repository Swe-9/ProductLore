import { afterAll, describe, expect, it } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { DemoRestrictedError, assertNotDemo, isDemoExplorer } from '@/lib/auth/demo'
import { AVATAR_STYLES, PORTRAIT_PARTS, PROFESSIONAL_PARTS, avatarUrl, isValidAvatar, renderAvatarSvg } from '@/lib/avatars'
import { closePool, many, maybeOne, withOwner, withTenant } from '@/lib/db'
import { DEMO_CONTEXT } from '@/lib/seed/context-data'
import { demoExplorer } from '@/lib/seed/demo-data'
import { addHistory } from '@/lib/seed/history'
import { demo } from '../helpers'

afterAll(async () => {
  await closePool()
})

describe('profile pictures', () => {
  it('accepts generated avatars and small photos only', () => {
    expect(isValidAvatar('style:professional:Emily Carter-2')).toBe(true)
    expect(isValidAvatar('style:portrait:x')).toBe(true)
    expect(isValidAvatar('style:notionists:x')).toBe(false) // retired casual style
    expect(isValidAvatar('style:unknown:x')).toBe(false)
    expect(isValidAvatar('style:professional:<script>')).toBe(false)
    expect(isValidAvatar('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(isValidAvatar('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false) // no SVG uploads (script risk)
    expect(isValidAvatar(`data:image/jpeg;base64,${'A'.repeat(300_000)}`)).toBe(false)
    expect(isValidAvatar('https://evil.example/x.png')).toBe(false)
  })

  it('formal styles: business attire, calm faces, no casual parts', () => {
    expect(PROFESSIONAL_PARTS.clothing).toEqual(['blazerAndShirt', 'blazerAndSweater', 'collarAndSweater'])
    for (const casual of ['tongue', 'vomit', 'screamOpen', 'eating', 'grimace']) expect(PROFESSIONAL_PARTS.mouth).not.toContain(casual)
    for (const casual of ['eyeRoll', 'hearts', 'winkWacky', 'xDizzy', 'cry']) expect(PROFESSIONAL_PARTS.eyes).not.toContain(casual)
    for (const casual of ['sunglasses', 'eyepatch', 'wayfarers', 'kurt']) expect(PROFESSIONAL_PARTS.accessories).not.toContain(casual)
    for (const casual of ['winterHat1', 'hat', 'shaggyMullet', 'frida', 'fro']) expect(PROFESSIONAL_PARTS.top).not.toContain(casual)
    for (const casual of ['pacifier', 'frown', 'surprise']) expect(PORTRAIT_PARTS.mouth).not.toContain(casual)
    for (const casual of ['sunglasses', 'sleep', 'wink']) expect(PORTRAIT_PARTS.eyes).not.toContain(casual)
    for (const casual of ['mohawk', 'cap', 'beanie', 'pigtails']) expect(PORTRAIT_PARTS.hair).not.toContain(casual)
  })

  it('renders both formal styles to self-contained SVG', () => {
    for (const s of Object.keys(AVATAR_STYLES) as (keyof typeof AVATAR_STYLES)[]) {
      const svg = renderAvatarSvg(s, 'Jordan Smith')
      expect(svg.startsWith('<svg')).toBe(true)
      // Only license / attribution metadata URLs; nothing that loads (no scripts, handlers, images or links).
      expect(svg).not.toMatch(/<script|<foreignObject|<image|\son[a-z]+=|(?:xlink:)?href=/i)

    }
    expect(avatarUrl('u1', null)).toBeNull()
    expect(avatarUrl('u1', '2026-01-01T00:00:00Z')).toMatch(/^\/api\/avatar\/u1\?v=\d+$/)
  })

  it('the database rejects unsafe values, and other tenants cannot read them', async () => {
    const u = await withOwner((c) => createUser(c, { name: 'Pic Tester', email: 'pic.tester@test.example', password: 'a-good-password-1' }))
    await expect(withOwner((c) => c.query(`update users set avatar = 'javascript:alert(1)' where id = $1`, [u]))).rejects.toThrow()
    await withOwner((c) => c.query(`update users set avatar = 'style:professional:Pic', avatar_updated_at = now() where id = $1`, [u]))
    // An unrelated tenant user cannot see this user (or their avatar) at all.
    const d = await demo()
    const seen = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => many(c, `select avatar from users where id = $1`, [u]))
    expect(seen).toHaveLength(0)
    // Tenant roles can never write the users table.
    await expect(withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`update users set avatar = null where id = $1`, [d.owner]))).rejects.toThrow()
  })

  it('every demo person has a professional avatar', async () => {
    const rows = await withOwner((c) => many<{ email: string; avatar: string | null }>(c, `select email, avatar from users where email like '%@analytics.example' or email = $1`, [demoExplorer.email]))
    expect(rows.length).toBeGreaterThanOrEqual(4)
    expect(rows.every((r) => r.avatar?.startsWith('style:professional:'))).toBe(true)
  })
})

describe('explore-the-demo account', () => {
  it('owns every demo workspace and nothing else', async () => {
    const d = await demo()
    const ws = await withOwner((c) => many<{ id: string; role: string }>(c, `select m.workspace_id as id, m.role from memberships m join users u on u.id = m.user_id where u.email = $1`, [demoExplorer.email]))
    expect(ws.map((w) => w.id).sort()).toEqual([d.saas, d.agent, d.pm, d.billing].sort())
    expect(ws.every((w) => w.role === 'owner')).toBe(true)
    expect(ws.map((w) => w.id)).not.toContain(d.sandbox)
  })

  it('is blocked from account and workspace actions that would break the demo', () => {
    expect(isDemoExplorer('EXPLORE@productlore.example')).toBe(true)
    expect(isDemoExplorer('emily@analytics.example')).toBe(false)
    expect(() => assertNotDemo({ email: demoExplorer.email }, 'Deleting a workspace')).toThrow(DemoRestrictedError)
    expect(() => assertNotDemo({ email: 'emily@analytics.example' }, 'Deleting a workspace')).not.toThrow()
  })
})

describe('demo context and activity history', () => {
  it('every demo task has a description and a product area', async () => {
    const d = await demo()
    for (const ws of [d.saas, d.agent, d.pm, d.billing]) {
      const r = await withOwner((c) => maybeOne<{ empty: number; noarea: number; total: number }>(c, `select count(*) filter (where description = '')::int as empty, count(*) filter (where area_id is null)::int as noarea, count(*)::int as total from tasks where workspace_id = $1 and external_id is null`, [ws]))
      expect(r!.total).toBeGreaterThan(5)
      expect(r!.empty).toBe(0)
      expect(r!.noarea).toBe(0)
    }
    expect(Object.keys(DEMO_CONTEXT).sort()).toEqual(['ai-agent', 'billing', 'pm-saas', 'saas'])
  })

  it('has months of history from several people, never in the future, and is idempotent', async () => {
    const d = await demo()
    const stats = async () =>
      (await withOwner((c) =>
        maybeOne<{ n: number; actors: number; span_days: number; future: number }>(
          c,
          `select count(*)::int as n, count(distinct actor_id)::int as actors, extract(day from max(created_at) - min(created_at))::int as span_days,
                  count(*) filter (where created_at > now())::int as future
           from audit_events where workspace_id = $1`,
          [d.pm],
        ),
      ))!
    const before = await stats()
    expect(before.n).toBeGreaterThan(150)
    expect(before.actors).toBeGreaterThanOrEqual(3)
    expect(before.span_days).toBeGreaterThan(120)
    expect(before.future).toBe(0)
    await addHistory(d.pm, () => undefined)
    expect((await stats()).n).toBe(before.n)
    // Every kind of work shows up.
    const kinds = await withOwner((c) => many<{ action: string }>(c, `select distinct action from audit_events where workspace_id = $1`, [d.pm]))
    for (const a of ['decision.created', 'task.moved', 'cycle.completed', 'member.joined', 'assumption.revalidated', 'comment.added', 'connector.synced']) expect(kinds.map((k) => k.action)).toContain(a)
  })

  it('history stays inside its workspace', async () => {
    const d = await demo()
    const leak = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => many(c, `select 1 from audit_events where workspace_id = $1`, [d.pm]))
    expect(leak).toHaveLength(0)
    // A brand-new workspace gets no demo history.
    const t = await withOwner(async (c) => {
      const u = await createUser(c, { name: 'Fresh Owner', email: 'fresh.history@test.example', password: 'a-good-password-1' })
      return (await createWorkspace(c, u, 'Fresh workspace')).id
    })
    const n = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from audit_events where workspace_id = $1 and data->>'history' = 'true'`, [t]))
    expect(n!.n).toBe(0)
  })
})
