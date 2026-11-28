import { CONNECTORS, type ConnectorKind } from '@/lib/connectors'
import { type Queryable, maybeOne } from '@/lib/db'
import { decryptSecret } from '@/lib/security/crypto'
import { runAssumptionWatch } from '@/lib/services/assumptions'
import { draftBrief, draftRetro } from '@/lib/services/drafts'
import { indexDecision, indexLearning, ingestDocument, processDocument } from '@/lib/services/indexing'
import { audit } from '@/lib/services/audit'
import { fetchJiraIssues, fetchLinearIssues, pendingPushes, pushJiraIssue, pushLinearIssue, upsertIssuesAsTasks } from '@/lib/sync/issues'
import type { Job, JobType } from './queue'

type Handler = (c: Queryable, job: Job) => Promise<unknown>

const str = (job: Job, key: string): string => {
  const v = job.payload[key]
  if (typeof v !== 'string') throw new Error(`Job ${job.type} missing payload.${key}`)
  return v
}

const optStr = (job: Job, key: string): string | null => (typeof job.payload[key] === 'string' ? (job.payload[key] as string) : null)

export const handlers: Record<JobType, Handler> = {
  'document.process': (c, job) => processDocument(c, job.workspace_id, str(job, 'documentId')),
  'decision.index': (c, job) => indexDecision(c, job.workspace_id, str(job, 'decisionId')),
  'learning.index': (c, job) => indexLearning(c, job.workspace_id, str(job, 'learningId')),
  'assumptions.watch': (c, job) => runAssumptionWatch(c, job.workspace_id, { fullScan: job.payload.fullScan === true, assumptionId: optStr(job, 'assumptionId') ?? undefined }),
  'retro.draft': async (c, job) => {
    const id = await draftRetro(c, job.workspace_id, str(job, 'experimentId'), optStr(job, 'requestedBy'))
    await audit(c, { workspaceId: job.workspace_id, actorId: null, action: 'learning.drafted', entity: 'learning', entityId: id })
    return { learningId: id }
  },
  'brief.draft': async (c, job) => {
    const id = await draftBrief(c, job.workspace_id, str(job, 'areaId'), optStr(job, 'requestedBy'))
    await audit(c, { workspaceId: job.workspace_id, actorId: null, action: 'brief.drafted', entity: 'brief', entityId: id })
    return { briefId: id }
  },
  'connector.sync': async (c, job) => {
    const id = str(job, 'connectorId')
    const conn = await maybeOne<{ id: string; kind: ConnectorKind; config: Record<string, unknown>; secret_ciphertext: string | null; cursor: Record<string, unknown>; area_id: string | null }>(
      c,
      `select id, kind, config, secret_ciphertext, cursor, area_id from connectors where id = $1 and workspace_id = $2`,
      [id, job.workspace_id],
    )
    if (!conn) return { skipped: true }
    // Demo connectors have no credentials and are never synced against a real API.
    if (conn.config.demo === true) {
      await c.query(`update connectors set status = 'idle', last_synced_at = now(), last_error = null where id = $1`, [id])
      return { skipped: 'demo' }
    }
    let result
    try {
      // Fetch first (no writes yet), so a remote failure leaves nothing half-applied.
      const secret = conn.secret_ciphertext ? (JSON.parse(decryptSecret(conn.secret_ciphertext)) as Record<string, string>) : {}
      result = await CONNECTORS[conn.kind].sync({ config: conn.config, secret, cursor: conn.cursor })
    } catch (err) {
      // Record the error and finish the job; the scheduler retries on the next sync interval.
      const message = (err as Error).message.slice(0, 500)
      await c.query(`update connectors set status = 'error', last_error = $2, last_synced_at = now() where id = $1`, [id, message])
      await audit(c, { workspaceId: job.workspace_id, actorId: null, action: 'connector.sync_failed', entity: 'connector', entityId: id, data: { message } })
      return { error: message }
    }
    let queued = 0
    for (const item of result.items) {
      const r = await ingestDocument(c, job.workspace_id, { ...item, connectorId: conn.id, areaId: conn.area_id })
      if (r.queued) queued++
    }
    // Two-way issue sync (opt-in per Linear / Jira connector): issues <-> tasks.
    let sync: { created: number; updated: number; pushed: number } | null = null
    if ((conn.kind === 'linear' || conn.kind === 'jira') && conn.config.syncTasks === true && conn.secret_ciphertext) {
      const secret = JSON.parse(decryptSecret(conn.secret_ciphertext)) as Record<string, string>
      const since = (conn.cursor.tasksSince as string | undefined) ?? null
      try {
        let pushed = 0
        for (const t of await pendingPushes(c, conn.id)) {
          if (t.external_source === 'linear') await pushLinearIssue(secret.apiKey!, t.external_id, { title: t.title, status: t.status, due: t.due_date })
          else await pushJiraIssue(conn.config as { baseUrl: string }, { email: secret.email!, apiToken: secret.apiToken! }, t.external_key, { title: t.title, status: t.status, due: t.due_date })
          await c.query(`update tasks set synced_at = now() where id = $1`, [t.id])
          pushed++
        }
        const issues =
          conn.kind === 'linear'
            ? await fetchLinearIssues({ teamKeys: (conn.config.teamKeys as string[] | undefined) ?? [] }, secret.apiKey!, since)
            : await fetchJiraIssues(conn.config as { baseUrl: string; jql: string }, { email: secret.email!, apiToken: secret.apiToken! }, since ? since.slice(0, 16).replace('T', ' ') : null)
        const r = await upsertIssuesAsTasks(c, job.workspace_id, conn.id, issues)
        const newest = issues.reduce<string | null>((m, i) => (!m || i.updatedAt > m ? i.updatedAt : m), since)
        result.cursor = { ...result.cursor, tasksSince: newest }
        sync = { ...r, pushed }
        if (r.created || r.updated || pushed) await audit(c, { workspaceId: job.workspace_id, actorId: null, action: 'connector.tasks_synced', entity: 'connector', entityId: id, data: { kind: conn.kind, ...sync } })
      } catch (err) {
        const message = `Task sync: ${(err as Error).message.slice(0, 400)}`
        await c.query(`update connectors set status = 'error', last_error = $2, last_synced_at = now() where id = $1`, [id, message])
        return { fetched: result.items.length, queued, error: message }
      }
    }
    await c.query(`update connectors set status = 'idle', cursor = $2, last_synced_at = now(), last_error = null where id = $1`, [id, result.cursor])
    return { fetched: result.items.length, queued, sync }
  },
}
