import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { LocalHashEmbedding } from '@/lib/ai/embeddings'
import { extractJson } from '@/lib/ai/llm'
import { localAnswer, localContradictions } from '@/lib/ai/local'
import type { SourceRecord } from '@/lib/ai/types'
import { adfToText } from '@/lib/connectors'
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from '@/lib/security/crypto'
import { daysUntil, effectiveConfidence } from '@/lib/services/assumptions'
import { metricMet } from '@/lib/services/drafts'
import { toTsQuery } from '@/lib/services/retrieval'
import { chunkText } from '@/lib/text/chunk'
import { contentTerms, termCoverage } from '@/lib/text/tokens'

describe('assumption decay', () => {
  const now = new Date('2026-06-01T00:00:00Z')
  it('halves confidence every half-life', () => {
    expect(effectiveConfidence(0.8, '2026-06-01T00:00:00Z', now)).toBe(0.8)
    expect(effectiveConfidence(0.8, new Date(now.getTime() - 90 * 86_400_000), now)).toBeCloseTo(0.4, 3)
    expect(effectiveConfidence(0.8, new Date(now.getTime() - 180 * 86_400_000), now, 90)).toBeCloseTo(0.2, 3)
    expect(effectiveConfidence(0.8, new Date(now.getTime() - 30 * 86_400_000), now, 30)).toBeCloseTo(0.4, 3)
  })
  it('counts days until review', () => {
    expect(daysUntil('2026-06-11', now)).toBe(10)
    expect(daysUntil('2026-05-30', now)).toBe(-2)
  })
})

describe('chunker', () => {
  it('keeps sentences intact and respects max size', () => {
    const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} talks about pricing decisions in detail.`).join(' ')
    const chunks = chunkText(text, { maxChars: 300, overlapChars: 60 })
    expect(chunks.length).toBeGreaterThan(5)
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(300)
      expect(c.endsWith('.')).toBe(true)
    }
  })
})

describe('text utils', () => {
  it('stems and removes stop words', () => {
    expect(contentTerms('Why did we choose the pricing model?')).toEqual(['pric', 'model'])
    expect(termCoverage('pricing changes', 'we changed prices')).toBe(1)
  })
  it('builds a safe tsquery', () => {
    expect(toTsQuery("Why did we do X'; drop table users; --")).toBe('drop | table | users')
    expect(toTsQuery('why the')).toBeNull()
  })
})

describe('local embedding', () => {
  it('is deterministic, normalised and lexically meaningful', async () => {
    const e = new LocalHashEmbedding()
    const [a, b, c] = await e.embed(['usage based pricing for reports', 'pricing based on report usage', 'mobile offline mode'])
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0)
    expect(a).toHaveLength(1536)
    expect(dot(a!, a!)).toBeCloseTo(1, 5)
    expect(dot(a!, b!)).toBeGreaterThan(dot(a!, c!))
    expect((await e.embed(['usage based pricing for reports']))[0]).toEqual(a)
  })
})

describe('local extractive provider', () => {
  const sources: SourceRecord[] = [
    { id: 's1', kind: 'source', title: 'Slack', text: 'We decided to defer offline mode because only 3% of mobile sessions start without connectivity.', relevance: 0.6 },
    { id: 's2', kind: 'source', title: 'Survey', text: 'Only 38% of enterprise buyers said they prefer usage-based billing; 54% prefer a predictable flat annual fee.', relevance: 0.6 },
  ]
  it('answers with verbatim quotes from sources', () => {
    const out = localAnswer({ question: 'Why did we defer offline mode?', sources })
    expect(out.status).toBe('answered')
    expect(out.claims[0]!.citations[0]!.sourceId).toBe('s1')
    expect(sources[0]!.text).toContain(out.claims[0]!.citations[0]!.quote)
  })
  it('reports insufficient evidence for unrelated questions', () => {
    expect(localAnswer({ question: 'Why did we choose Postgres over MongoDB?', sources }).status).toBe('insufficient_evidence')
  })
  it('flags contradictions on polarity mismatch or matching invalidation signals', () => {
    const v = localContradictions({
      assumptions: [
        { id: 'a1', statement: 'Enterprise buyers prefer usage-based billing over flat annual fees.', signals: ['enterprise buyers prefer a predictable flat annual fee'] },
        { id: 'a2', statement: 'Very few mobile sessions start without connectivity, so offline mode is low priority.', signals: ['offline sessions increase above 10%'] },
      ],
      sources,
    }).verdicts
    expect(v.some((x) => x.assumptionId === 'a1' && x.sourceId === 's2')).toBe(true)
    // s1 *supports* a2 (same polarity) and must not be flagged.
    expect(v.some((x) => x.assumptionId === 'a2' && x.sourceId === 's1')).toBe(false)
  })
})

describe('extractJson', () => {
  it('extracts the first JSON object from fenced model output', () => {
    expect(extractJson('```json\n{"a": {"b": "}"}}\n``` trailing')).toEqual({ a: { b: '}' } })
    expect(() => extractJson('no json here')).toThrow()
  })
  it('works with zod schemas for validation', () => {
    const s = z.object({ status: z.enum(['answered']) })
    expect(s.safeParse(extractJson('{"status":"hacked"}')).success).toBe(false)
  })
})

describe('crypto', () => {
  it('hashes and verifies passwords', async () => {
    const h = await hashPassword('correct horse 1')
    expect(await verifyPassword('correct horse 1', h)).toBe(true)
    expect(await verifyPassword('wrong', h)).toBe(false)
  })
  it('round-trips encrypted secrets and detects tampering', () => {
    const ct = encryptSecret('{"botToken":"xoxb-1"}')
    expect(decryptSecret(ct)).toBe('{"botToken":"xoxb-1"}')
    const parts = ct.split('.')
    parts[3] = Buffer.from('tampered').toString('base64url')
    expect(() => decryptSecret(parts.join('.'))).toThrow()
  })
})

describe('misc', () => {
  it('evaluates metric direction', () => {
    expect(metricMet({ direction: 'increase', predicted: 36, actual: 39 })).toBe(true)
    expect(metricMet({ direction: 'decrease', predicted: 2, actual: 2.1 })).toBe(false)
    expect(metricMet({ direction: 'increase', predicted: 1, actual: null })).toBeNull()
  })
  it('converts Jira ADF to text', () => {
    expect(adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'World' }] }] }).trim()).toBe('Hello\n\nWorld')
  })
})
