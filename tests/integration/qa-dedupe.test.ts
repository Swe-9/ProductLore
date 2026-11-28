import { afterAll, describe, expect, it } from 'vitest'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { drainQueue } from '@/lib/jobs/runner'
import { ingestDocument } from '@/lib/services/indexing'
import { answerQuestion, questionHistory } from '@/lib/services/qa'
import { demo } from '../helpers'

afterAll(() => closePool())

const count = (ws: string, key: string) => withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from qa_logs where workspace_id = $1 and question_key = $2`, [ws, key]))

describe('duplicate question handling', () => {
  it('reuses the verified answer for a repeated (differently worded) question without re-running or re-logging', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.agent, userId: d.agentOwner }
    const first = await withTenant(ctx, (c) => answerQuestion(c, ctx, 'Why did we choose pgvector over a managed vector database?', { refresh: true }))
    expect(first.status).toBe('answered')
    expect(first.reused).toBeFalsy()
    const key = (await withOwner((c) => maybeOne<{ question_key: string }>(c, `select question_key from qa_logs where id = $1`, [first.id])))!.question_key
    const before = (await count(d.agent, key))!.n

    // Same question, different casing / punctuation / filler, asked by a teammate.
    const again = await withTenant({ workspaceId: d.agent, userId: d.agentEditor }, (c) => answerQuestion(c, { workspaceId: d.agent, userId: d.agentEditor }, 'why did we CHOOSE pgvector over a managed VECTOR database'))
    expect(again.reused).toBeTruthy()
    expect(again.reused!.askedBy).toBe('Ryan Mitchell')
    expect(again.id).toBe(first.id)
    expect(again.claims).toEqual(first.claims)
    expect((await count(d.agent, key))!.n).toBe(before)
  })

  it('re-runs when asked to refresh, and when new content has been indexed since', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.agent, userId: d.agentOwner }
    const q = 'Why did we pilot on 10% of tier-1 tickets?'
    const a = await withTenant(ctx, (c) => answerQuestion(c, ctx, q, { refresh: true }))
    const b = await withTenant(ctx, (c) => answerQuestion(c, ctx, q, { refresh: true }))
    expect(b.reused).toBeFalsy()
    expect(b.id).not.toBe(a.id)

    expect((await withTenant(ctx, (c) => answerQuestion(c, ctx, q))).reused).toBeTruthy()
    await withTenant(ctx, (c) => ingestDocument(c, d.agent, { sourceType: 'upload', externalId: 'test:pilot-note', title: 'Pilot note', content: 'We piloted on 10% of tier-1 tickets because support on-call could monitor that volume.' }))
    await drainQueue({ waitForDelayedMs: 30_000 })
    const fresh = await withTenant(ctx, (c) => answerQuestion(c, ctx, q))
    expect(fresh.reused).toBeFalsy()
  })

  it('never reuses answers across workspaces', async () => {
    const d = await demo()
    const r = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => answerQuestion(c, { workspaceId: d.sandbox, userId: d.outsider }, 'Why did we choose pgvector over a managed vector database?'))
    expect(r.reused).toBeFalsy()
    expect(r.status).toBe('insufficient_evidence')
  })

  it('history collapses duplicates into one entry with a count', async () => {
    const d = await demo()
    const h = await withTenant({ workspaceId: d.agent, userId: d.agentOwner }, (c) => questionHistory(c, 50))
    const keys = h.map((x) => x.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(h.find((x) => /pilot on 10%/i.test(x.question))!.times).toBeGreaterThanOrEqual(3)
  })
})
