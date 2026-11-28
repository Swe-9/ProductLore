import { afterAll, describe, expect, it } from 'vitest'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { type Job, claimJobs, enqueue, failJob, reapStaleJobs } from '@/lib/jobs/queue'
import { runJob } from '@/lib/jobs/runner'
import { authenticate } from '@/lib/auth/accounts'
import { demo, expectDenied } from '../helpers'

afterAll(() => closePool())

describe('job queue', () => {
  it('deduplicates queued jobs by key', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.editor }
    const a = await withTenant(ctx, (c) => enqueue(c, d.saas, 'assumptions.watch', {}, { dedupeKey: 'test-dedupe', runAt: new Date(Date.now() + 3_600_000) }))
    const b = await withTenant(ctx, (c) => enqueue(c, d.saas, 'assumptions.watch', {}, { dedupeKey: 'test-dedupe' }))
    expect(a).toBeTypeOf('number')
    expect(b).toBeNull()
    await withOwner((c) => c.query(`delete from jobs where id = $1`, [a]))
  })

  it('tenants cannot enqueue jobs for another workspace', async () => {
    const d = await demo()
    await expectDenied(withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => enqueue(c, d.saas, 'assumptions.watch')))
  })

  it('retries with backoff and dead-letters after max attempts', async () => {
    const d = await demo()
    const id = await withOwner((c) => enqueue(c, d.saas, 'document.process', {}, { maxAttempts: 2, priority: 1 }))
    const claim = async () => (await withOwner((c) => claimJobs(c, 'test', 10))).find((j) => j.id === id) as Job
    const first = await claim()
    await runJob(first) // missing documentId -> throws -> requeued with backoff
    let row = await withOwner((c) => maybeOne<{ status: string; attempts: number; last_error: string }>(c, `select status, attempts, last_error from jobs where id = $1`, [id]))
    expect(row).toMatchObject({ status: 'queued', attempts: 1 })
    expect(row!.last_error).toContain('documentId')
    await withOwner((c) => c.query(`update jobs set run_at = now() where id = $1`, [id]))
    const second = await claim()
    await withOwner((c) => failJob(c, second, 'boom'))
    row = await withOwner((c) => maybeOne(c, `select status, attempts from jobs where id = $1`, [id]))
    expect(row).toMatchObject({ status: 'dead', attempts: 2 })
  })

  it('reaps jobs from crashed workers', async () => {
    const d = await demo()
    const id = await withOwner((c) => enqueue(c, d.saas, 'assumptions.watch', {}, { runAt: new Date(Date.now() + 3_600_000) }))
    await withOwner((c) => c.query(`update jobs set status = 'running', locked_at = now() - interval '1 hour' where id = $1`, [id]))
    expect(await withOwner((c) => reapStaleJobs(c, 15))).toBeGreaterThanOrEqual(1)
    const row = await withOwner((c) => maybeOne<{ status: string }>(c, `select status from jobs where id = $1`, [id]))
    expect(row!.status).toBe('queued')
    await withOwner((c) => c.query(`delete from jobs where id = $1`, [id]))
  })
})

describe('authentication', () => {
  it('accepts valid credentials and throttles brute force', async () => {
    const ok = await authenticate('emily@analytics.example', 'productlore-demo-2026', '10.0.0.1')
    expect(ok).toBeTruthy()
    for (let i = 0; i < 8; i++) {
      await authenticate('olivia@analytics.example', 'wrong-password', '10.0.0.2').catch(() => undefined)
    }
    await expect(authenticate('olivia@analytics.example', 'productlore-demo-2026', '10.0.0.3')).rejects.toThrow(/Too many failed attempts/)
    await withOwner((c) => c.query(`delete from auth_throttle`))
  })

  it('does not reveal whether an email exists', async () => {
    await expect(authenticate('nobody@nowhere.example', 'x', '10.0.0.9')).rejects.toThrow('Invalid email or password.')
    await expect(authenticate('emily@analytics.example', 'x', '10.0.0.9')).rejects.toThrow('Invalid email or password.')
    await withOwner((c) => c.query(`delete from auth_throttle`))
  })
})
