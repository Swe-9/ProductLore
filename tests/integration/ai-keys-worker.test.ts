import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { setLLMForTests } from '@/lib/ai/llm'
import { getPersonalKeyInfo, personalLLM, removePersonalKey } from '@/lib/ai/personal-keys'
import { llmFor } from '@/lib/ai/policy'
import { closePool, many, maybeOne, withOwner, withTenant, withWorker } from '@/lib/db'
import { beat, retire, workerStatus } from '@/lib/jobs/heartbeat'
import { encryptSecret } from '@/lib/security/crypto'
import { demo } from '../helpers'

afterAll(async () => {
  await closePool()
})
afterEach(() => setLLMForTests(undefined))

const FAKE_KEY = 'AIzaPersonalTestKey0000000000000000000'

async function person(email: string) {
  return withOwner(async (c) => {
    const u = await createUser(c, { name: 'Key Owner', email, password: 'a-good-password-1' })
    return { userId: u, workspaceId: (await createWorkspace(c, u, `WS ${email}`)).id }
  })
}

/** Store a key directly (savePersonalKey verifies against Google, which tests must not call). */
async function storeKey(userId: string, model = 'gemini-flash-lite-latest') {
  await withOwner((c) =>
    c.query(
      `insert into user_ai_keys (user_id, provider, model, key_ciphertext, key_hint, verified_at) values ($1, 'gemini', $2, $3, '…0000', now())
       on conflict (user_id) do update set model = excluded.model, key_ciphertext = excluded.key_ciphertext`,
      [userId, model, encryptSecret(FAKE_KEY)],
    ),
  )
}

describe('personal Gemini key', () => {
  it('is used for AI the person starts, ahead of the workspace and server keys', async () => {
    const t = await person('personal.key@test.example')
    await storeKey(t.userId)
    const mine = await withTenant(t, (c) => llmFor(c, t.workspaceId, t.userId))
    expect(mine.name).toBe('gemini')
    expect(mine.model).toBe('gemini-flash-lite-latest')
    // Someone else in the same workspace does not get it.
    const other = await withOwner(async (c) => {
      const u = await createUser(c, { name: 'Colleague', email: 'colleague.key@test.example', password: 'a-good-password-1' })
      await c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, 'editor')`, [t.workspaceId, u])
      return u
    })
    expect(await withTenant({ workspaceId: t.workspaceId, userId: other }, (c) => personalLLM(c, other))).toBeNull()
    // Background work without a requester uses the shared key, not anyone's personal key.
    const shared = await withWorker(t.workspaceId, (c) => llmFor(c, t.workspaceId))
    expect(await withWorker(t.workspaceId, (c) => personalLLM(c, t.userId))).not.toBeNull()
    expect(shared).not.toBe(mine)
  })

  it('works inside worker jobs for the person who requested them', async () => {
    const t = await person('personal.worker@test.example')
    await storeKey(t.userId)
    const p = await withWorker(t.workspaceId, (c) => llmFor(c, t.workspaceId, t.userId))
    expect(p.name).toBe('gemini')
  })

  it('is ignored when the workspace has external AI turned off', async () => {
    const t = await person('personal.offline@test.example')
    await storeKey(t.userId)
    await withOwner((c) => c.query(`update workspaces set settings = settings || '{"externalAi": false}' where id = $1`, [t.workspaceId]))
    const p = await withTenant(t, (c) => llmFor(c, t.workspaceId, t.userId))
    expect(p.name).toBe('local')
  })

  it('test-injected providers still win, so the suite stays deterministic', async () => {
    const t = await person('personal.test@test.example')
    await storeKey(t.userId)
    const fake = { name: 'fake', model: 'fake-1', generate: async <S extends z.ZodTypeAny>() => ({}) as z.infer<S> }
    setLLMForTests(fake)
    expect(await withTenant(t, (c) => llmFor(c, t.workspaceId, t.userId))).toBe(fake)
  })

  it('is encrypted at rest, never readable by tenant roles, and removable', async () => {
    const t = await person('personal.secret@test.example')
    await storeKey(t.userId)
    const raw = await withOwner((c) => maybeOne<{ key_ciphertext: string }>(c, `select key_ciphertext from user_ai_keys where user_id = $1`, [t.userId]))
    expect(raw!.key_ciphertext).not.toContain(FAKE_KEY)
    await expect(withTenant(t, (c) => c.query(`select * from user_ai_keys`))).rejects.toThrow()
    await expect(withWorker(t.workspaceId, (c) => c.query(`select * from user_ai_keys`))).rejects.toThrow()
    const info = await getPersonalKeyInfo(t.userId)
    expect(info).toMatchObject({ provider: 'gemini', hint: '…0000' })
    expect(JSON.stringify(info)).not.toContain(FAKE_KEY)
    await removePersonalKey(t.userId)
    expect(await getPersonalKeyInfo(t.userId)).toBeNull()
  })

  it('is deleted with the account', async () => {
    const t = await person('personal.gone@test.example')
    await storeKey(t.userId)
    await withOwner(async (c) => {
      await c.query(`delete from workspaces where id = $1`, [t.workspaceId])
      await c.query(`delete from users where id = $1`, [t.userId])
    })
    expect(await withOwner((c) => many(c, `select 1 from user_ai_keys where user_id = $1`, [t.userId]))).toHaveLength(0)
  })
})

describe('background worker heartbeat', () => {
  it('reports running while a worker beats, and down when it stops', async () => {
    await withOwner((c) => c.query(`delete from worker_heartbeats`))
    expect((await workerStatus()).running).toBe(false)
    await beat('test-worker-1', 2, 7)
    const s = await workerStatus()
    expect(s).toMatchObject({ running: true, workers: 1 })
    await withOwner((c) => c.query(`update worker_heartbeats set beat_at = now() - interval '2 minutes' where worker_id = 'test-worker-1'`))
    expect((await workerStatus()).running).toBe(false)
    await retire('test-worker-1')
    expect((await withOwner((c) => many(c, `select 1 from worker_heartbeats`))).length).toBe(0)
  })

  it('counts jobs that have waited too long', async () => {
    const d = await demo()
    await withOwner((c) => c.query(`insert into jobs (workspace_id, type, payload, run_at) values ($1, 'noop.test', '{}', now() - interval '5 minutes')`, [d.sandbox]))
    expect((await workerStatus()).stuckJobs).toBeGreaterThan(0)
    await withOwner((c) => c.query(`delete from jobs where type = 'noop.test'`))
  })

  it('tenant roles cannot read or forge heartbeats', async () => {
    const d = await demo()
    await expect(withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => c.query(`select * from worker_heartbeats`))).rejects.toThrow()
    await expect(withWorker(d.saas, (c) => c.query(`insert into worker_heartbeats (worker_id) values ('forged')`))).rejects.toThrow()
  })
})
