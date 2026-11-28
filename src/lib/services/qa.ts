/**
 * "Why did we do X?" - grounded Q&A.
 *
 * Pipeline: retrieve (hybrid, RLS-scoped) -> drop quarantined chunks -> fence
 * sources as untrusted -> model returns schema-checked JSON -> every citation
 * is validated against the retrieved set and quoted verbatim -> claims without
 * a valid citation are dropped -> if nothing survives, the answer is
 * "Not enough evidence". The full trace is logged to qa_logs.
 *
 * Duplicate questions: a question is normalised to a key. If the same
 * question was answered in this workspace and nothing new has been indexed
 * since, the earlier (already validated) answer is returned instead of
 * re-running the model, and no duplicate log row is written.
 */
import { providerLabel } from '@/lib/ai/llm'
import { llmFor } from '@/lib/ai/policy'
import { answerPrompt } from '@/lib/ai/prompts'
import { answerOutputSchema } from '@/lib/ai/schemas'
import type { GenerateMeta, SourceRecord } from '@/lib/ai/types'
import { type Confidence, type ValidatedClaim, type ValidationReport, overallConfidence, sourceMap, validateClaims } from '@/lib/citations/validate'
import { type Queryable, maybeOne } from '@/lib/db'
import { env } from '@/lib/env'
import { sanitizeUntrusted } from '@/lib/security/injection'
import { contentTerms } from '@/lib/text/tokens'
import { chunkToSource, retrieve } from './retrieval'

export const INSUFFICIENT_EVIDENCE_MESSAGE = 'Not enough evidence to answer this from the ingested sources.'

/** Below this hybrid relevance a chunk is not considered evidence at all. */
export const MIN_RELEVANCE = 0.12

export interface AnswerResult {
  id?: string
  status: 'answered' | 'insufficient_evidence'
  message: string | null
  claims: ValidatedClaim[]
  confidence: Confidence | null
  provider: string
  fallbackReason?: string | null
  retrieved: { id: string; title: string; sourceType: string | null; relevance: number }[]
  quarantinedCount: number
  validation: ValidationReport | null
  /** Set when this answer was reused from an earlier identical question. */
  reused?: { askedAt: string; askedBy: string | null; times: number } | null
}

/**
 * Normalised question identity: case, punctuation, stop words, word order and
 * simple inflections are ignored ("Why did we move to usage pricing?" ==
 * "why did we MOVE to usage-based pricing").
 */
export function questionKey(q: string): string {
  return [...new Set(contentTerms(q))].sort().join(' ')
}

export async function answerQuestion(
  c: Queryable,
  ctx: { workspaceId: string; userId: string },
  rawQuestion: string,
  opts: { areaId?: string | null; log?: boolean; refresh?: boolean } = {},
): Promise<AnswerResult> {
  const question = sanitizeUntrusted(rawQuestion).trim().replace(/\s+/g, ' ').slice(0, 1000)
  const key = `${questionKey(question)}${opts.areaId ? `|area:${opts.areaId}` : ''}`

  if (!opts.refresh && key) {
    const prior = await findReusableAnswer(c, ctx.workspaceId, key)
    if (prior) return prior
  }

  const llm = await llmFor(c, ctx.workspaceId, ctx.userId)
  const { chunks, quarantined } = await retrieve(c, ctx.workspaceId, question, { limit: 8, areaId: opts.areaId, userId: ctx.userId })
  const evidence = chunks.filter((ch) => ch.relevance >= MIN_RELEVANCE)
  const sources: SourceRecord[] = evidence.map(chunkToSource)
  const retrieved = sources.map((s) => ({ id: s.id, title: s.title, sourceType: s.sourceType ?? null, relevance: Number((s.relevance ?? 0).toFixed(3)) }))
  const meta: GenerateMeta = {}
  let provider = providerLabel(llm)

  let result: AnswerResult
  if (sources.length === 0) {
    result = insufficient(provider, retrieved, quarantined.length, null)
  } else {
    const { system, prompt } = answerPrompt(question, sources)
    const out = await llm.generate({ task: 'answer', system, prompt, schema: answerOutputSchema, input: { question, sources }, meta })
    provider = meta.provider ?? provider
    const { claims, report } = validateClaims(out.claims, sourceMap(sources), { quarantineThreshold: env().QUARANTINE_RISK_THRESHOLD })
    if (out.status === 'insufficient_evidence' || claims.length === 0) {
      result = insufficient(provider, retrieved, quarantined.length, report)
    } else {
      result = { status: 'answered', message: null, claims, confidence: overallConfidence(claims), provider, retrieved, quarantinedCount: quarantined.length, validation: report }
    }
  }
  result.fallbackReason = meta.fallbackReason ?? null

  if (opts.log !== false) {
    const r = await c.query<{ id: string }>(
      `insert into qa_logs (workspace_id, user_id, question, question_key, status, answer, retrieved_chunk_ids, provider)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [
        ctx.workspaceId,
        ctx.userId,
        question,
        key,
        result.status,
        {
          message: result.message,
          claims: result.claims,
          confidence: result.confidence,
          validation: result.validation,
          quarantinedCount: result.quarantinedCount,
          retrieved: result.retrieved,
          fallbackReason: result.fallbackReason,
        },
        sources.map((s) => s.id),
        result.provider,
      ],
    )
    result.id = r.rows[0]!.id
  }
  return result
}

/** Most recent answer for this question key, if nothing has been indexed since it was produced. */
async function findReusableAnswer(c: Queryable, workspaceId: string, key: string): Promise<AnswerResult | null> {
  const row = await maybeOne<{
    id: string
    status: 'answered' | 'insufficient_evidence'
    answer: Omit<AnswerResult, 'status' | 'provider'>
    provider: string
    created_at: string
    asked_by: string | null
    times: number
  }>(
    c,
    `select q.id, q.status, q.answer, q.provider, q.created_at::text, u.name as asked_by,
            (select count(*)::int from qa_logs x where x.workspace_id = q.workspace_id and x.question_key = q.question_key) as times
     from qa_logs q left join users u on u.id = q.user_id
     where q.workspace_id = $1 and q.question_key = $2 and q.status in ('answered', 'insufficient_evidence')
       and q.created_at > now() - interval '30 days'
       and not exists (select 1 from chunks ch where ch.workspace_id = q.workspace_id and ch.created_at > q.created_at)
     order by q.created_at desc limit 1`,
    [workspaceId, key],
  )
  if (!row) return null
  // Every cited chunk must still exist (a source may have been deleted).
  const cited = [...new Set((row.answer.claims ?? []).flatMap((cl) => cl.citations.map((ci) => ci.sourceId)))].filter((id) => /^[0-9a-f-]{36}$/.test(id))
  if (cited.length) {
    const n = await maybeOne<{ n: number }>(c, `select count(*)::int as n from chunks where id = any($1)`, [cited])
    if ((n?.n ?? 0) !== cited.length) return null
  }
  return {
    id: row.id,
    status: row.status,
    message: row.answer.message ?? (row.status === 'insufficient_evidence' ? INSUFFICIENT_EVIDENCE_MESSAGE : null),
    claims: row.answer.claims ?? [],
    confidence: row.answer.confidence ?? null,
    provider: row.provider,
    fallbackReason: row.answer.fallbackReason ?? null,
    retrieved: row.answer.retrieved ?? [],
    quarantinedCount: row.answer.quarantinedCount ?? 0,
    validation: row.answer.validation ?? null,
    reused: { askedAt: row.created_at, askedBy: row.asked_by, times: row.times },
  }
}

function insufficient(provider: string, retrieved: AnswerResult['retrieved'], quarantinedCount: number, validation: ValidationReport | null): AnswerResult {
  return { status: 'insufficient_evidence', message: INSUFFICIENT_EVIDENCE_MESSAGE, claims: [], confidence: null, provider, retrieved, quarantinedCount, validation }
}

export interface QuestionHistoryItem {
  key: string
  question: string
  status: string
  times: number
  lastAskedAt: string
  lastId: string
}

/** Distinct recent questions for the history panel (duplicates collapsed). */
export async function questionHistory(c: Queryable, limit = 12): Promise<QuestionHistoryItem[]> {
  const r = await c.query<QuestionHistoryItem>(
    `select distinct on (coalesce(question_key, question)) coalesce(question_key, question) as key, question, status,
            count(*) over (partition by coalesce(question_key, question))::int as times,
            created_at::text as "lastAskedAt", id as "lastId"
     from qa_logs order by coalesce(question_key, question), created_at desc`,
  )
  return r.rows.sort((a, b) => b.lastAskedAt.localeCompare(a.lastAskedAt)).slice(0, limit)
}

/** Load a logged answer (for re-opening from history). */
export async function loadAnswer(c: Queryable, id: string): Promise<{ question: string; result: AnswerResult } | null> {
  const row = await maybeOne<{ question: string; status: 'answered' | 'insufficient_evidence'; answer: Omit<AnswerResult, 'status' | 'provider'>; provider: string; created_at: string; asked_by: string | null }>(
    c,
    `select q.question, q.status, q.answer, q.provider, q.created_at::text, u.name as asked_by from qa_logs q left join users u on u.id = q.user_id where q.id = $1`,
    [id],
  )
  if (!row) return null
  return {
    question: row.question,
    result: {
      id,
      status: row.status,
      message: row.answer.message ?? null,
      claims: row.answer.claims ?? [],
      confidence: row.answer.confidence ?? null,
      provider: row.provider,
      retrieved: row.answer.retrieved ?? [],
      quarantinedCount: row.answer.quarantinedCount ?? 0,
      validation: row.answer.validation ?? null,
      reused: { askedAt: row.created_at, askedBy: row.asked_by, times: 1 },
    },
  }
}
