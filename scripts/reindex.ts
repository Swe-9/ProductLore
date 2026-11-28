/**
 * Re-index every workspace (e.g. after changing EMBEDDING_PROVIDER or adding
 * GEMINI_API_KEY). Queues jobs; the worker does the embedding, honouring each
 * workspace's external-AI setting.   npm run db:reindex
 */
import { closePool, many, withOwner } from '../src/lib/db'
import { enqueue } from '../src/lib/jobs/queue'

const n = await withOwner(async (c) => {
  let count = 0
  const rows = async (sql: string) => many<{ id: string; workspace_id: string }>(c, sql)
  for (const d of await rows(`select id, workspace_id from documents`)) {
    if (await enqueue(c, d.workspace_id, 'document.process', { documentId: d.id }, { dedupeKey: `doc:${d.id}`, priority: 60 })) count++
  }
  for (const d of await rows(`select id, workspace_id from decisions`)) {
    if (await enqueue(c, d.workspace_id, 'decision.index', { decisionId: d.id }, { dedupeKey: `decision:${d.id}`, priority: 60 })) count++
  }
  for (const l of await rows(`select id, workspace_id from learnings where status = 'published'`)) {
    if (await enqueue(c, l.workspace_id, 'learning.index', { learningId: l.id }, { dedupeKey: `learning:${l.id}`, priority: 60 })) count++
  }
  return count
})
console.log(`[reindex] queued ${n} jobs; the worker will process them (npm run worker / dev:all).`)
await closePool()
