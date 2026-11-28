/**
 * Ingestion and indexing. Untrusted documents are sanitised, risk-scored for
 * prompt injection, chunked and embedded. Decisions and *published* learnings
 * are indexed so Q&A can cite the team's own records.
 */
import { getLocalEmbedder } from '@/lib/ai/embeddings'
import { embedderFor } from '@/lib/ai/policy'
import { type Queryable, many, maybeOne, toVectorLiteral } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { sanitizeUntrusted, scanForInjection } from '@/lib/security/injection'
import { sha256 } from '@/lib/security/crypto'
import { chunkText } from '@/lib/text/chunk'

export interface IngestInput {
  sourceType: 'slack' | 'gdrive' | 'jira' | 'upload' | 'linear' | 'notion' | 'confluence' | 'meeting'
  externalId: string
  title: string
  content: string
  url?: string | null
  author?: string | null
  sourceCreatedAt?: string | null
  areaId?: string | null
  connectorId?: string | null
  metadata?: Record<string, unknown>
}

export const MAX_DOCUMENT_CHARS = 500_000

/**
 * Upserts a document. Unchanged content (same hash) is a no-op; changed
 * content is re-processed asynchronously. Returns the document id and whether
 * processing was scheduled.
 */
export async function ingestDocument(c: Queryable, workspaceId: string, input: IngestInput): Promise<{ id: string; queued: boolean }> {
  const content = sanitizeUntrusted(input.content).slice(0, MAX_DOCUMENT_CHARS)
  if (!content.trim()) throw new Error('Document has no text content')
  const hash = sha256(`${input.title}\n${content}`)
  const existing = await maybeOne<{ id: string; content_hash: string }>(
    c,
    `select id, content_hash from documents where workspace_id = $1 and source_type = $2 and external_id = $3`,
    [workspaceId, input.sourceType, input.externalId],
  )
  if (existing && existing.content_hash === hash) return { id: existing.id, queued: false }
  const row = await maybeOne<{ id: string }>(
    c,
    `insert into documents (workspace_id, connector_id, source_type, external_id, title, url, author, source_created_at, content, content_hash, area_id, metadata, status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending')
     on conflict (workspace_id, source_type, external_id) do update set
       title = excluded.title, url = excluded.url, author = excluded.author, source_created_at = excluded.source_created_at,
       content = excluded.content, content_hash = excluded.content_hash,
       area_id = coalesce(excluded.area_id, documents.area_id), metadata = excluded.metadata,
       status = 'pending', error = null, ingested_at = now()
     returning id`,
    [
      workspaceId,
      input.connectorId ?? null,
      input.sourceType,
      input.externalId.slice(0, 500),
      sanitizeUntrusted(input.title).slice(0, 300) || 'Untitled',
      input.url ?? null,
      input.author ? sanitizeUntrusted(input.author).slice(0, 200) : null,
      input.sourceCreatedAt ?? null,
      content,
      hash,
      input.areaId ?? null,
      input.metadata ?? {},
    ],
  )
  const id = row!.id
  await enqueue(c, workspaceId, 'document.process', { documentId: id }, { dedupeKey: `doc:${id}`, priority: 50 })
  return { id, queued: true }
}

async function embedAndInsert(
  c: Queryable,
  workspaceId: string,
  origin: 'source' | 'decision' | 'learning',
  ref: { documentId?: string; decisionId?: string; learningId?: string },
  pieces: string[],
): Promise<number> {
  if (pieces.length === 0) return 0
  let embedder = await embedderFor(c, workspaceId)
  let vectors: number[][]
  try {
    vectors = await embedder.embed(pieces, 'document')
  } catch (err) {
    // The AI provider is down, out of quota or misconfigured. Index with the
    // offline embedder instead of failing: the content is searchable at once
    // (full-text search spans all models), and the next re-index upgrades it.
    if (embedder.name === 'local') throw err
    console.warn(`[indexing] ${embedder.name} embeddings failed, using offline embeddings: ${(err as Error).message.slice(0, 160)}`)
    embedder = getLocalEmbedder()
    vectors = await embedder.embed(pieces, 'document')
  }
  for (let i = 0; i < pieces.length; i++) {
    const risk = origin === 'source' ? chunkRisk(pieces, i) : { score: 0, reasons: [] }
    await c.query(
      `insert into chunks (workspace_id, origin, document_id, decision_id, learning_id, ordinal, content, embedding, embedding_model, risk_score, risk_reasons)
       values ($1, $2, $3, $4, $5, $6, $7, $8::vector, $9, $10, $11)`,
      [workspaceId, origin, ref.documentId ?? null, ref.decisionId ?? null, ref.learningId ?? null, i, pieces[i], toVectorLiteral(vectors[i]!), embedder.model, risk.score, risk.reasons],
    )
  }
  return pieces.length
}

/**
 * Risk of chunk i, scanned together with the tail of the previous chunk and
 * the head of the next one, so an injection split across a chunk boundary is
 * still attributed to both chunks.
 */
export function chunkRisk(pieces: string[], i: number): { score: number; reasons: string[] } {
  const prev = i > 0 ? pieces[i - 1]!.slice(-300) : ''
  const next = i + 1 < pieces.length ? pieces[i + 1]!.slice(0, 300) : ''
  const own = scanForInjection(pieces[i]!)
  const windowed = scanForInjection(`${prev} ${pieces[i]} ${next}`)
  return windowed.score > own.score ? windowed : own
}

export async function processDocument(c: Queryable, workspaceId: string, documentId: string): Promise<{ chunks: number; risk: number }> {
  const doc = await maybeOne<{ id: string; title: string; content: string }>(c, `select id, title, content from documents where id = $1 and workspace_id = $2`, [documentId, workspaceId])
  if (!doc) return { chunks: 0, risk: 0 }
  const risk = scanForInjection(doc.content)
  await c.query(`delete from chunks where document_id = $1 and workspace_id = $2`, [documentId, workspaceId])
  const pieces = chunkText(doc.content)
  const n = await embedAndInsert(c, workspaceId, 'source', { documentId }, pieces)
  await c.query(`update documents set status = 'processed', processed_at = now(), risk_score = $2, risk_reasons = $3, error = null where id = $1`, [documentId, risk.score, risk.reasons])
  await enqueue(c, workspaceId, 'assumptions.watch', { reason: 'new-content' }, { dedupeKey: 'watch', priority: 80, runAt: new Date(Date.now() + 5_000) })
  return { chunks: n, risk: risk.score }
}

export function decisionText(d: { title: string; context: string; options: { title: string; description?: string; pros?: string; cons?: string }[]; choice: string; rationale: string; decided_at: string | null; owner_name?: string | null }): string {
  const lines = [`Decision: ${d.title}.`]
  if (d.decided_at) lines.push(`Decided on ${d.decided_at}${d.owner_name ? ` by ${d.owner_name}` : ''}.`)
  if (d.context) lines.push(`Context: ${d.context}`)
  if (d.options.length) {
    lines.push(
      `Options considered: ${d.options
        .map((o) => [o.title, o.description, o.pros ? `pros: ${o.pros}` : '', o.cons ? `cons: ${o.cons}` : ''].filter(Boolean).join(' - '))
        .join('; ')}.`,
    )
  }
  if (d.choice) lines.push(`Choice: ${d.choice}`)
  if (d.rationale) lines.push(`Rationale: ${d.rationale}`)
  return lines.join('\n')
}

export async function indexDecision(c: Queryable, workspaceId: string, decisionId: string): Promise<number> {
  const d = await maybeOne<Parameters<typeof decisionText>[0]>(
    c,
    `select d.title, d.context, d.options, d.choice, d.rationale, d.decided_at::text, u.name as owner_name
     from decisions d left join users u on u.id = d.owner_id where d.id = $1 and d.workspace_id = $2`,
    [decisionId, workspaceId],
  )
  await c.query(`delete from chunks where decision_id = $1 and workspace_id = $2`, [decisionId, workspaceId])
  if (!d) return 0
  return embedAndInsert(c, workspaceId, 'decision', { decisionId }, chunkText(decisionText(d), { maxChars: 1200 }))
}

export function learningText(l: { title: string; summary: string; body: Record<string, unknown> }): string {
  const lines = [`Learning: ${l.title}.`]
  if (l.summary) lines.push(l.summary)
  for (const [section, value] of Object.entries(l.body ?? {})) {
    if (!Array.isArray(value) || value.length === 0) continue
    const label = section.replace(/([A-Z])/g, ' $1').toLowerCase()
    const items = value.map((v) => (typeof v === 'string' ? v : typeof v === 'object' && v && 'text' in v ? String((v as { text: unknown }).text) : '')).filter(Boolean)
    if (items.length) lines.push(`${label[0]!.toUpperCase()}${label.slice(1)}: ${items.join(' ')}`)
  }
  return lines.join('\n')
}

/** Indexes a learning; the DB trigger rejects this unless the learning is published. */
export async function indexLearning(c: Queryable, workspaceId: string, learningId: string): Promise<number> {
  const l = await maybeOne<{ title: string; summary: string; body: Record<string, unknown>; status: string }>(
    c,
    `select title, summary, body, status from learnings where id = $1 and workspace_id = $2`,
    [learningId, workspaceId],
  )
  await c.query(`delete from chunks where learning_id = $1 and workspace_id = $2`, [learningId, workspaceId])
  if (!l || l.status !== 'published') return 0
  return embedAndInsert(c, workspaceId, 'learning', { learningId }, chunkText(learningText(l), { maxChars: 1200 }))
}

export async function reindexWorkspace(c: Queryable, workspaceId: string) {
  const docs = await many<{ id: string }>(c, `select id from documents where workspace_id = $1`, [workspaceId])
  for (const d of docs) await processDocument(c, workspaceId, d.id)
  const decisions = await many<{ id: string }>(c, `select id from decisions where workspace_id = $1`, [workspaceId])
  for (const d of decisions) await indexDecision(c, workspaceId, d.id)
  const learnings = await many<{ id: string }>(c, `select id from learnings where workspace_id = $1 and status = 'published'`, [workspaceId])
  for (const l of learnings) await indexLearning(c, workspaceId, l.id)
}
