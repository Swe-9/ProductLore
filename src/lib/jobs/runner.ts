import { hostname } from 'node:os'
import { many, withOwner, withWorker } from '@/lib/db'
import { ProviderError } from '@/lib/ai/types'
import { handlers } from './handlers'
import { NotFoundError } from '@/lib/services/records'
import { type Job, claimJobs, completeJob, enqueue, failJob, reapStaleJobs } from './queue'

export const WORKER_ID = `${hostname()}:${process.pid}`

/** Executes one claimed job inside a tenant-scoped worker transaction. */
/** No job may hold a worker slot longer than this; it fails (and is retried) instead. */
export const JOB_TIMEOUT_MS = 5 * 60_000

class JobTimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new JobTimeoutError(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms)))]).finally(() => clearTimeout(timer))
}

export async function runJob(job: Job, timeoutMs = JOB_TIMEOUT_MS): Promise<void> {
  const handler = handlers[job.type]
  try {
    if (!handler) throw new ProviderError(`Unknown job type ${job.type}`, false)
    // A hung network or database call must never freeze the worker: the slot is
    // released when the timeout fires, and the job is retried with backoff.
    await withTimeout(withWorker(job.workspace_id, (c) => handler(c, job)), timeoutMs, `Job ${job.type}`)
    await withOwner((c) => completeJob(c, job.id))
  } catch (err) {
    // Retrying cannot bring back a deleted record, so "not found" fails the job immediately.
    const gone = err instanceof NotFoundError || /\bnot found\b/i.test((err as Error).message)
    const retryable = !gone && (!(err instanceof ProviderError) || err.retryable)
    console.error(`[worker] job ${job.id} (${job.type}) failed (attempt ${job.attempts}):`, (err as Error).message)
    await withOwner((c) => failJob(c, job, (err as Error).message, retryable))
  }
}

/**
 * Claims and runs ready jobs until the queue is empty or `maxJobs` is reached.
 * With `waitForDelayedMs`, intentionally delayed first attempts are pulled
 * forward and jobs waiting on retry backoff are awaited (seed / CLI use).
 */
export async function drainQueue(opts: { batch?: number; maxJobs?: number; waitForDelayedMs?: number } = {}): Promise<number> {
  let processed = 0
  const max = opts.maxJobs ?? Infinity
  const deadline = Date.now() + (opts.waitForDelayedMs ?? 0)
  while (processed < max) {
    if (opts.waitForDelayedMs) await withOwner((c) => c.query(`update jobs set run_at = now() where status = 'queued' and attempts = 0 and run_at > now()`))
    const jobs = await withOwner((c) => claimJobs(c, WORKER_ID, Math.min(opts.batch ?? 4, max - processed)))
    if (jobs.length === 0) {
      if (!opts.waitForDelayedMs || Date.now() > deadline) break
      const pending = await withOwner((c) => c.query<{ next: Date | null }>(`select min(run_at) as next from jobs where status = 'queued'`))
      const next = pending.rows[0]?.next
      if (!next || next.getTime() > deadline) break
      await new Promise((r) => setTimeout(r, Math.max(200, next.getTime() - Date.now())))
      continue
    }
    for (const job of jobs) {
      await runJob(job)
      processed++
    }
  }
  return processed
}

/** Periodic scheduler: enqueue watcher runs and connector syncs for every workspace. */
export async function scheduleRecurring(opts: { watchIntervalMinutes: number; syncIntervalMinutes: number }) {
  await withOwner(async (c) => {
    await reapStaleJobs(c)
    const workspaces = await many<{ id: string; last_run_at: string | null }>(
      c,
      `select w.id, ws.last_run_at::text from workspaces w left join watch_state ws on ws.workspace_id = w.id`,
    )
    for (const w of workspaces) {
      if (!w.last_run_at || Date.now() - new Date(w.last_run_at).getTime() > opts.watchIntervalMinutes * 60_000) {
        await enqueue(c, w.id, 'assumptions.watch', { reason: 'scheduled' }, { dedupeKey: 'watch', priority: 90 })
      }
    }
    const due = await many<{ id: string; workspace_id: string }>(
      c,
      `select id, workspace_id from connectors where secret_ciphertext is not null
       and (last_synced_at is null or last_synced_at < now() - make_interval(mins => $1))`,
      [opts.syncIntervalMinutes],
    )
    for (const conn of due) await enqueue(c, conn.workspace_id, 'connector.sync', { connectorId: conn.id }, { dedupeKey: `sync:${conn.id}`, priority: 70 })
  })
}
