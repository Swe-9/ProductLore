import { afterAll, describe, expect, it } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { readGoogleLoginState, resolveGoogleUser, startGoogleLogin } from '@/lib/auth/google-login'
import { llmFor } from '@/lib/ai/policy'
import { getWorkspaceKeyInfo, removeWorkspaceKey, saveWorkspaceKey } from '@/lib/ai/workspace-keys'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { expectDenied } from '../helpers'

afterAll(() => closePool())

async function fresh(email: string) {
  return withOwner(async (c) => {
    const userId = await createUser(c, { name: 'Key Owner', email, password: 'a-good-password-1' })
    const ws = await createWorkspace(c, userId, `WS ${email}`)
    return { userId, workspaceId: ws.id }
  })
}

describe('bring your own AI key', () => {
  it('stores the key encrypted, exposes only a hint, and uses it for that workspace only', async () => {
    const a = await fresh('byok.a@test.example')
    const b = await fresh('byok.b@test.example')
    const key = 'AIzaSyTESTKEY0123456789abcdefghijklmnopq'
    await saveWorkspaceKey(a.workspaceId, a.userId, 'gemini', 'gemini-flash-lite-latest', key)
    const info = await getWorkspaceKeyInfo(a.workspaceId)
    expect(info).toMatchObject({ provider: 'gemini', model: 'gemini-flash-lite-latest', hint: '…nopq' })
    const raw = await withOwner((c) => maybeOne<{ key_ciphertext: string }>(c, `select key_ciphertext from workspace_ai_keys where workspace_id = $1`, [a.workspaceId]))
    expect(raw!.key_ciphertext).not.toContain(key)

    const llmA = await withTenant(a, (c) => llmFor(c, a.workspaceId))
    const llmB = await withTenant(b, (c) => llmFor(c, b.workspaceId))
    expect(llmA.name).toBe('gemini')
    expect(llmA).not.toBe(llmB) // B has no key: server default, never A's key

    // Turning external AI off always wins over the workspace key.
    await withOwner((c) => c.query(`update workspaces set settings = settings || '{"externalAi": false}' where id = $1`, [a.workspaceId]))
    expect((await withTenant(a, (c) => llmFor(c, a.workspaceId))).name).toBe('local')

    await removeWorkspaceKey(a.workspaceId)
    expect(await getWorkspaceKeyInfo(a.workspaceId)).toBeNull()
  })

  it('tenant roles cannot read or write any workspace key table directly', async () => {
    const a = await fresh('byok.c@test.example')
    await saveWorkspaceKey(a.workspaceId, a.userId, 'openai', 'gpt-4o-mini', 'sk-test0123456789abcdefghijk')
    await expectDenied(withTenant(a, (c) => c.query(`select key_ciphertext from workspace_ai_keys`)))
    await expectDenied(withTenant(a, (c) => c.query(`delete from workspace_ai_keys`)))
    await expectDenied(withTenant(a, (c) => c.query(`select * from user_identities`)))
  })
})

describe('Google sign-in', () => {
  it('rejects a callback whose state does not match the browser cookie, and accepts the real one', () => {
    process.env.GOOGLE_CLIENT_ID ??= 'test-client.apps.googleusercontent.com'
    const { url, cookie } = startGoogleLogin({ mode: 'login', next: '/decisions' })
    const state = new URL(url).searchParams.get('state')!
    expect(new URL(url).searchParams.get('scope')).toBe('openid email profile')
    expect(new URL(url).searchParams.get('code_challenge_method')).toBe('S256')
    expect(readGoogleLoginState(cookie, state)?.next).toBe('/decisions')
    expect(readGoogleLoginState(cookie, 'forged-state-value-000000000000')).toBeNull()
    expect(readGoogleLoginState(`${cookie}x`, state)).toBeNull()
    expect(readGoogleLoginState(undefined, state)).toBeNull()
    // open redirects are not possible
    const evil = startGoogleLogin({ mode: 'login', next: '//evil.example' })
    expect(readGoogleLoginState(evil.cookie, new URL(evil.url).searchParams.get('state'))!.next).toBe('/dashboard')
  })

  it('links an existing account by verified email, then by Google subject; new users get a workspace', async () => {
    const existing = await fresh('google.link@test.example')
    const state = { next: '/dashboard', mode: 'login' as const, nonce: 'n', verifier: 'v', exp: Date.now() + 60_000 }
    const r1 = await resolveGoogleUser({ sub: 'g-sub-1', email: 'Google.Link@test.example', name: 'Key Owner' }, state)
    expect(r1).toEqual({ userId: existing.userId, created: false })
    // Email changes at Google do not matter once linked.
    const r2 = await resolveGoogleUser({ sub: 'g-sub-1', email: 'renamed@test.example' }, state)
    expect(r2.userId).toBe(existing.userId)

    const r3 = await resolveGoogleUser({ sub: 'g-sub-new', email: 'brand.new@test.example', name: 'Brand New' }, { ...state, mode: 'signup', workspaceName: 'Brand Team' })
    expect(r3.created).toBe(true)
    expect(r3.slug).toBeTruthy()
    const ws = await withOwner((c) => maybeOne<{ name: string; role: string }>(c, `select w.name, m.role from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = $1`, [r3.userId]))
    expect(ws).toEqual({ name: 'Brand Team', role: 'owner' })
  })
})
