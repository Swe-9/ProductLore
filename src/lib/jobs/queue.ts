/**
 * Postgres-backed durable job queue (SKIP LOCKED). Jobs are enqueued inside
 * the caller's tenant transaction (RLS ensures a tenant can only enqueue for
 * itself) and executed by the worker inside a `withWorker(workspaceId)`
 * transaction, so handlers are tenant-isolated by the database too.
 */
import type { Queryable } from '@/lib/db'

export type JobType =
  | 'document.process'
  | 'decision.index'
  | 'learning.index'
  | 'connector.sync'
  | 'assumptions.watch'
  | 'retro.draft'
  | 'brief.draft'

export interface Job {
  id: number
  workspace_id: string
  type: JobType
  payload: Record<string, unknown>
  attempts: number
  max_attempts: number
}

export interface EnqueueOptions {
  runAt?: Date
  priority?: number
  maxAttempts?: number
  /** At most one queued/running job per key. */
  dedupeKey?: string
}

export async function enqueue(c: Queryable, workspaceId: string, type: JobType, payload: Record<string, unknown> = {}, opts: EnqueueOptions = {}): Promise<number | null> {
  const r = await c.query<{ id: number }>(
    `insert into jobs (workspace_id, type, payload, run_at, priority, max_attempts, dedupe_key)
     values ($1, $2, $3, coalesce($4, now()), $5, $6, $7)
     on conflict (dedupe_key) where dedupe_key is not null and status in ('queued', 'running') do nothing
     returning id`,
    [workspaceId, type, payload, opts.runAt ?? null, opts.priority ?? 100, opts.maxAttempts ?? 5, opts.dedupeKey ? `${workspaceId}:${opts.dedupeKey}` : null],
  )
  // Serverless hosts (Vercel) have no always-on worker: process the job right
  // after this request finishes. No-op when a worker process is running.
  if (r.rows[0] && (process.env.VERCEL === '1' || process.env.PRODUCTLORE_INLINE_JOBS === 'true')) {
    const { kickJobs } = await import('./serverless')
    await kickJobs().catch(() => undefined)
  }
  return r.rows[0]?.id ?? null
}

/** Claims up to `limit` ready jobs. Must run as the schema owner (worker bookkeeping). */
export async function claimJobs(c: Queryable, workerId: string, limit: number): Promise<Job[]> {
  const r = await c.query<Job>(
    `update jobs set status = 'running', locked_at = now(), locked_by = $1, attempts = attempts + 1
     where id in (
       select id from jobs where status = 'queued' and run_at <= now()
       order by priority, run_at, id
       for update skip locked
       limit $2
     )
     returning id, workspace_id, type, payload, attempts, max_attempts`,
    [workerId, limit],
  )
  return r.rows
}

export async function completeJob(c: Queryable, id: number) {
  await c.query(`update jobs set status = 'succeeded', finished_at = now(), locked_at = null, last_error = null where id = $1`, [id])
}

/** Exponential backoff with jitter; moves to `dead` after max_attempts or for non-retryable errors. */
export async function failJob(c: Queryable, job: Job, error: string, retryable = true) {
  const dead = !retryable || job.attempts >= job.max_attempts
  const delaySec = Math.min(3600, 2 ** job.attempts * 5) * (0.8 + Math.random() * 0.4)
  await c.query(
    `update jobs set status = $2, last_error = $3, locked_at = null,
       run_at = case when $2 = 'queued' then now() + make_interval(secs => $4) else run_at end,
       finished_at = case when $2 = 'dead' then now() else null end
     where id = $1`,
    [job.id, dead ? 'dead' : 'queued', error.slice(0, 2000), delaySec],
  )
}

/** Re-queue jobs whose worker died mid-flight. */
export async function reapStaleJobs(c: Queryable, staleAfterMinutes = 15): Promise<number> {
  const r = await c.query(
    `update jobs set status = 'queued', locked_at = null, locked_by = null, last_error = 'reaped: worker lease expired'
     where status = 'running' and locked_at < now() - make_interval(mins => $1)`,
    [staleAfterMinutes],
  )
  return r.rowCount ?? 0
}
