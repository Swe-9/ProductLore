/**
 * Hybrid retrieval over the tenant's chunk index: pgvector cosine similarity
 * fused with Postgres full-text rank. All queries run under RLS, and the
 * explicit workspace filter is kept as a second guard.
 */
import { embedderFor } from '@/lib/ai/policy'
import type { SourceRecord } from '@/lib/ai/types'
import { type Queryable, many, toVectorLiteral } from '@/lib/db'
import { env } from '@/lib/env'
import { STOPWORDS, tokenize } from '@/lib/text/tokens'

export interface RetrievedChunk {
  chunkId: string
  origin: 'source' | 'decision' | 'learning'
  content: string
  similarity: number
  textRank: number
  relevance: number
  riskScore: number
  riskReasons: string[]
  documentId: string | null
  decisionId: string | null
  learningId: string | null
  title: string
  sourceType: string
  url: string | null
  author: string | null
  date: string | null
  createdAt: string
}

export interface RetrieveOptions {
  /** Person running the search (their personal key embeds the query). */
  userId?: string | null
  limit?: number
  areaId?: string | null
  origins?: ('source' | 'decision' | 'learning')[]
  /** Only chunks created after this instant (used by the assumption watcher). */
  since?: string | null
  includeQuarantined?: boolean
}

/** OR-query of content words; safe for to_tsquery (alphanumerics only). */
export function toTsQuery(q: string): string | null {
  const words = [...new Set(tokenize(q).map((w) => w.replace(/[^a-z0-9]/g, '')).filter((w) => w.length >= 2 && !STOPWORDS.has(w)))]
  return words.length ? words.slice(0, 24).join(' | ') : null
}

export async function retrieve(c: Queryable, workspaceId: string, query: string, opts: RetrieveOptions = {}): Promise<{ chunks: RetrievedChunk[]; quarantined: RetrievedChunk[] }> {
  const embedder = await embedderFor(c, workspaceId, opts.userId)
  // If the embedding provider is down / rate-limited, degrade to full-text search only.
  let vec: number[] | null = null
  try {
    vec = (await embedder.embed([query], 'query'))[0] ?? null
  } catch (err) {
    console.warn(`[retrieval] query embedding failed, using full-text search only: ${(err as Error).message.slice(0, 160)}`)
  }
  const limit = opts.limit ?? 10
  const rows = await many<RetrievedChunk>(
    c,
    `with q as (select $2::vector as v, case when $3::text is null then null else to_tsquery('english', $3::text) end as tq, $4::text as model),
     eligible as (
       select ch.id, ch.embedding, ch.embedding_model, ch.tsv from chunks ch
       where ch.workspace_id = $1
         and ($5::chunk_origin[] is null or ch.origin = any($5::chunk_origin[]))
         and ($6::timestamptz is null or ch.created_at > $6::timestamptz)
         and ($7::uuid is null or exists (
               select 1 from documents d where d.id = ch.document_id and d.area_id = $7
               union all select 1 from decisions d where d.id = ch.decision_id and d.area_id = $7
               union all select 1 from learnings l where l.id = ch.learning_id and l.area_id = $7))
     ),
     -- Vector search only compares embeddings from the same model.
     vec as (select e.id from eligible e, q where q.v is not null and e.embedding_model = q.model order by e.embedding <=> q.v limit $8 * 4),
     -- Full-text search works across all chunks, whichever model embedded them.
     fts as (
       select e.id from eligible e, q
       where q.tq is not null and e.tsv @@ q.tq
       order by ts_rank_cd(e.tsv, q.tq, 32) desc
       limit $8 * 4
     ),
     ids as (select id from vec union select id from fts),
     merged as (
       select ch.*, case when q.v is not null and ch.embedding_model = q.model then 1 - (ch.embedding <=> q.v) else 0 end as similarity,
              case when q.tq is null then 0 else ts_rank_cd(ch.tsv, q.tq, 32) end as text_rank
       from chunks ch join ids on ids.id = ch.id, q
     )
     select m.id as "chunkId", m.origin, m.content, m.similarity::float8 as similarity, m.text_rank::float8 as "textRank",
            (case when q2.v is null then least(1, m.text_rank * 4)
                  else 0.6 * greatest(m.similarity, 0) + 0.4 * least(1, m.text_rank * 4) end)::float8 as relevance,
            m.risk_score::float8 as "riskScore", m.risk_reasons as "riskReasons",
            m.document_id as "documentId", m.decision_id as "decisionId", m.learning_id as "learningId",
            coalesce(doc.title, dec.title, lrn.title) as title,
            case m.origin when 'source' then doc.source_type::text when 'decision' then 'decision' else 'learning' end as "sourceType",
            doc.url, doc.author,
            coalesce(doc.source_created_at::date::text, dec.decided_at::text, lrn.published_at::date::text) as date,
            m.created_at::text as "createdAt"
     from merged m cross join (select v from q) q2
     left join documents doc on doc.id = m.document_id
     left join decisions dec on dec.id = m.decision_id
     left join learnings lrn on lrn.id = m.learning_id
     order by relevance desc
     limit $8 * 2`,
    [workspaceId, vec ? toVectorLiteral(vec) : null, toTsQuery(query), embedder.model, opts.origins ?? null, opts.since ?? null, opts.areaId ?? null, limit],
  )
  const threshold = env().QUARANTINE_RISK_THRESHOLD
  const quarantined = rows.filter((r) => r.riskScore >= threshold)
  const safe = rows.filter((r) => opts.includeQuarantined || r.riskScore < threshold).slice(0, limit)
  return { chunks: safe, quarantined }
}

export function chunkToSource(ch: RetrievedChunk): SourceRecord {
  return {
    id: ch.chunkId,
    kind: ch.origin,
    title: ch.title,
    text: ch.content,
    sourceType: ch.sourceType,
    url: ch.url,
    author: ch.author,
    date: ch.date,
    documentId: ch.documentId,
    entityId: ch.decisionId ?? ch.learningId,
    relevance: ch.relevance,
    riskScore: ch.riskScore,
  }
}
