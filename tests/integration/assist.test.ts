import { afterAll, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { setLLMForTests } from '@/lib/ai/llm'
import type { GenerateRequest, LLMProvider } from '@/lib/ai/types'
import { closePool, maybeOne, withOwner, withTenant } from '@/lib/db'
import { drainQueue } from '@/lib/jobs/runner'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { PACKS, loadSamplePack, removeSampleData } from '@/lib/seed/packs'
import { structureDecision, suggestSignals } from '@/lib/services/assist'
import { ingestDocument } from '@/lib/services/indexing'
import { answerQuestion, questionHistory } from '@/lib/services/qa'
import { demo } from '../helpers'

afterAll(async () => {
  setLLMForTests(undefined)
  await closePool()
})

function counting(): LLMProvider & { calls: number } {
  const p = {
    name: 'counting',
    model: 'test',
    calls: 0,
    async generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>) {
      if (req.task === 'answer') p.calls++
      const { LocalProvider } = await import('@/lib/ai/local')
      return new LocalProvider().generate(req)
    },
  }
  return p
}

describe('duplicate questions', () => {
  it('reuses a verified answer for the same question (any phrasing / user) without calling the model or logging twice', async () => {
    const d = await demo()
    const llm = counting()
    setLLMForTests(llm)
    try {
      const q1 = await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => answerQuestion(c, { workspaceId: d.saas, userId: d.owner }, 'Why did we defer offline mode on mobile?'))
      expect(q1.reused).toBeUndefined()
      const q2 = await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) => answerQuestion(c, { workspaceId: d.saas, userId: d.editor }, '  why did we DEFER offline-mode on mobile ??'))
      expect(q2.reused).toBeTruthy()
      expect(q2.reused!.askedBy).toBe('Emily Carter')
      expect(q2.id).toBe(q1.id)
      expect(q2.claims).toEqual(q1.claims)
      expect(llm.calls).toBe(1)
      const logs = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from qa_logs where workspace_id = $1 and question_key = $2`, [d.saas, 'defer mobil mode offlin']))
      expect(logs!.n).toBe(1)

      // Refresh forces a new run.
      await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) => answerQuestion(c, { workspaceId: d.saas, userId: d.editor }, 'Why did we defer offline mode on mobile?', { refresh: true }))
      expect(llm.calls).toBe(2)

      // New evidence invalidates the cached answer.
      await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) =>
        ingestDocument(c, d.saas, { sourceType: 'upload', externalId: 'test:offline-2', title: 'Mobile note', content: 'We deferred offline mode because offline sessions were rare in telemetry.' }),
      )
      await drainQueue({ waitForDelayedMs: 30_000 })
      const q3 = await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) => answerQuestion(c, { workspaceId: d.saas, userId: d.editor }, 'Why did we defer offline mode on mobile?'))
      expect(q3.reused).toBeUndefined()
      expect(llm.calls).toBe(3)

      const hist = await withTenant({ workspaceId: d.saas, userId: d.owner }, (c) => questionHistory(c, 50))
      const entry = hist.find((h) => h.question.toLowerCase().includes('offline mode'))!
      expect(entry.times).toBe(3)
      expect(hist.filter((h) => h.key === entry.key)).toHaveLength(1)
    } finally {
      setLLMForTests(undefined)
    }
  })

  it('never reuses answers across workspaces', async () => {
    const d = await demo()
    const r = await withTenant({ workspaceId: d.sandbox, userId: d.outsider }, (c) => answerQuestion(c, { workspaceId: d.sandbox, userId: d.outsider }, 'Why did we defer offline mode on mobile?'))
    expect(r.reused).toBeUndefined()
    expect(r.status).toBe('insufficient_evidence')
  })
})

describe('demo workspaces', () => {
  it('every demo workspace has content for every tab and status', async () => {
    const d = await demo()
    for (const ws of [d.saas, d.agent, d.pm, d.billing]) {
      const r = await withOwner((c) =>
        maybeOne<Record<string, number>>(
          c,
          `select
             (select count(distinct status)::int from decisions where workspace_id = $1) as decision_statuses,
             (select count(*)::int from assumptions where workspace_id = $1 and status = 'at_risk') as at_risk,
             (select count(*)::int from assumptions where workspace_id = $1 and status = 'validated') as validated,
             (select count(*)::int from assumptions where workspace_id = $1 and status = 'invalidated') as invalidated,
             (select count(distinct status)::int from experiments where workspace_id = $1) as experiment_statuses,
             (select count(*)::int from learnings where workspace_id = $1 and status = 'published') as published,
             (select count(*)::int from learnings where workspace_id = $1 and status = 'draft') + (select count(*)::int from briefs where workspace_id = $1 and status = 'draft') as drafts,
             (select count(*)::int from qa_logs where workspace_id = $1) as questions,
             (select count(*)::int from assumption_flags where workspace_id = $1 and status = 'open') as open_flags,
             (select count(distinct source_type)::int from documents where workspace_id = $1) as source_types`,
          [ws],
        ),
      )
      if (process.env.DEBUG_DEMO) console.log(ws, JSON.stringify(r))
      expect(r!.decision_statuses).toBeGreaterThanOrEqual(3)
      expect(r!.experiment_statuses).toBe(3)
      for (const k of ['at_risk', 'validated', 'invalidated', 'published', 'drafts', 'questions', 'open_flags']) expect(r![k], k).toBeGreaterThan(0)
      expect(r!.source_types).toBeGreaterThanOrEqual(3)
    }
  })

  it('every demo workspace has a realistic pipeline: demo connectors, synced sources and a screened / indexed trail', async () => {
    const d = await demo()
    for (const ws of [d.saas, d.agent, d.pm, d.billing]) {
      const r = await withOwner((c) =>
        maybeOne<{ connectors: number; with_secret: number; linked: number; synced: number; screened: number; quarantined: number }>(
          c,
          `select (select count(*)::int from connectors where workspace_id = $1 and coalesce((config->>'demo')::boolean, false)) as connectors,
                  (select count(*)::int from connectors where workspace_id = $1 and coalesce((config->>'demo')::boolean, false) and secret_ciphertext is not null) as with_secret,
                  (select count(*)::int from documents d join connectors k on k.id = d.connector_id where d.workspace_id = $1 and coalesce((k.config->>'demo')::boolean, false)) as linked,
                  (select count(*)::int from audit_events where workspace_id = $1 and action = 'connector.synced') as synced,
                  (select count(*)::int from audit_events where workspace_id = $1 and action = 'document.screened') as screened,
                  (select count(*)::int from audit_events where workspace_id = $1 and action = 'document.screened' and (data->>'quarantined')::boolean) as quarantined`,
          [ws],
        ),
      )
      expect(r!.connectors).toBe(3)
      expect(r!.with_secret).toBe(0) // demo connectors never call a real API
      expect(r!.linked).toBeGreaterThan(5)
      expect(r!.synced).toBe(r!.linked)
      expect(r!.quarantined).toBeGreaterThanOrEqual(1)
    }
  })

  it('offers every complete demo project as a workspace template', async () => {
    const { workspaceTemplates } = await import('@/lib/seed/templates')
    const t = workspaceTemplates()
    expect(t.map((x) => x.key).sort()).toEqual(Object.keys(PACKS).sort())
    for (const x of t) expect(x.counts.decisions).toBeGreaterThanOrEqual(6)
  })

  it('uses no real company names or legacy demo names', async () => {
    const text = JSON.stringify(PACKS)
    expect(text).not.toMatch(/acme|globex|atlas(?!sian)|pinecone|stripe|okta|azure/i)
  })
})

describe('sample projects for new workspaces', () => {
  it('loads the AI-agent pack as removable sample data and removes it cleanly', async () => {
    const ws = await withOwner(async (c) => {
      const u = await createUser(c, { name: 'New PM', email: 'new.pm@startup.example', password: 'a-good-password-1' })
      const w = await createWorkspace(c, u, 'Fresh Startup')
      return { userId: u, workspaceId: w.id }
    })
    await withTenant(ws, (c) => loadSamplePack(c, ws, 'ai-agent'))
    await expect(withTenant(ws, (c) => loadSamplePack(c, ws, 'ai-agent'))).rejects.toThrow(/already loaded/)
    await drainQueue({ waitForDelayedMs: 60_000 })
    const counts = await withTenant(ws, (c) =>
      maybeOne<{ decisions: number; docs: number; drafts: number; flags: number; published: number }>(
        c,
        `select (select count(*)::int from decisions) as decisions, (select count(*)::int from documents) as docs,
                (select count(*)::int from learnings where status = 'draft') + (select count(*)::int from briefs where status = 'draft') as drafts,
                (select count(*)::int from assumption_flags where kind = 'contradiction') as flags,
                (select count(*)::int from learnings where status = 'published') as published`,
      ),
    )
    expect(counts!.decisions).toBe(PACKS["ai-agent"].decisions.length)
    expect(counts!.docs).toBeGreaterThanOrEqual(14)
    expect(counts!.drafts).toBe(3) // 2 retros + 1 brief, all awaiting human review
    expect(counts!.published).toBe(0) // nothing auto-approved
    expect(counts!.flags).toBeGreaterThan(0)
    // Real (non-sample) work is preserved on removal.
    await withTenant(ws, (c) => c.query(`insert into decisions (workspace_id, title) values ($1, 'Our real decision')`, [ws.workspaceId]))
    await withTenant(ws, (c) => removeSampleData(c, ws))
    const left = await withTenant(ws, (c) => maybeOne<{ decisions: number; docs: number; areas: number }>(c, `select (select count(*)::int from decisions) as decisions, (select count(*)::int from documents) as docs, (select count(*)::int from product_areas where is_sample) as areas`))
    expect(left).toEqual({ decisions: 1, docs: 0, areas: 0 })
  })
})

describe('quick capture assists', () => {
  it('structures a pasted thread into a decision draft (offline provider)', async () => {
    const d = await demo()
    const r = await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) =>
      structureDecision(c, d.saas, 'Jake: We decided to move the weekly release to Tuesdays because Monday on-call is overloaded. We considered Thursdays. Assume support volume is lower on Tuesdays.'),
    )
    expect(r.draft.title).toMatch(/move the weekly release to Tuesdays/i)
    expect(r.draft.rationale).toContain('on-call is overloaded')
    expect(r.draft.options.map((o) => o.title)).toContain('Thursdays')
  })

  it('suggested signals come back sanitised (no links or markup)', async () => {
    const d = await demo()
    setLLMForTests({ name: 'evil', model: 'x', generate: (async () => ({ signals: ['[click](https://evil.example) churn rises above 5%', '<b>NPS drops</b>'] })) as LLMProvider['generate'] })
    try {
      const r = await withTenant({ workspaceId: d.saas, userId: d.editor }, (c) => suggestSignals(c, d.saas, 'Churn stays below 3%'))
      expect(r.signals).toEqual(['click churn rises above 5%', 'NPS drops'])
    } finally {
      setLLMForTests(undefined)
    }
  })
})
