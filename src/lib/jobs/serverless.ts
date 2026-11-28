/**
 * Serverless job processing (Vercel and similar hosts with no always-on worker).
 *
 * Two triggers share one bounded runner:
 *  - right after a request that queued work, via Next's `after()` (the
 *    response is sent first; the job runs in the same function invocation);
 *  - a scheduled call to /api/jobs/run (Vercel Cron, or any uptime pinger),
 *    which also runs the periodic watcher and connector syncs.
 *
 * Each run is time-boxed so it ends well inside the platform's function limit,
 * and claiming uses FOR UPDATE SKIP LOCKED, so overlapping runs never take the
 * same job. A heartbeat row lets Settings show that jobs are being processed.
 */
import { withOwner } from '@/lib/db'
import { env } from '@/lib/env'
import { beat } from './heartbeat'
import { claimJobs } from './queue'
import { WORKER_ID, runJob, scheduleRecurring } from './runner'

export const SERVERLESS = () => process.env.VERCEL === '1' || process.env.PRODUCTLORE_INLINE_JOBS === 'true'

/** Runs queued jobs until the queue is empty or the time budget is spent. */
export async function runQueuedJobs(opts: { budgetMs?: number; maxJobs?: number; schedule?: boolean } = {}): Promise<{ processed: number; leftover: boolean }> {
  const budget = opts.budgetMs ?? 45_000
  const deadline = Date.now() + budget
  const id = `${WORKER_ID}:serverless`
  if (opts.schedule) {
    const e = env()
    await scheduleRecurring({ watchIntervalMinutes: e.WATCH_INTERVAL_MINUTES, syncIntervalMinutes: e.CONNECTOR_SYNC_INTERVAL_MINUTES }).catch((err) => console.error('[jobs] schedule failed', (err as Error).message))
  }
  let processed = 0
  let leftover = false
  while (Date.now() < deadline - 5_000 && processed < (opts.maxJobs ?? 50)) {
    const [job] = await withOwner((c) => claimJobs(c, id, 1))
    if (!job) break
    // Each job's own limit is the remaining budget, so the invocation never overruns.
    await runJob(job, Math.max(5_000, deadline - Date.now() - 2_000))
    processed++
  }
  if (processed) await beat(id, 1, processed).catch(() => undefined)
  leftover = (await withOwner((c) => c.query<{ n: number }>(`select count(*)::int as n from jobs where status = 'queued' and run_at <= now()`))).rows[0]!.n > 0
  return { processed, leftover }
}

/**
 * After a request that enqueued work, process it in the background of the same
 * invocation (serverless only; a long-running worker handles it otherwise).
 */
let kicked = false
export async function kickJobs() {
  if (!SERVERLESS() || kicked) return
  kicked = true
  const { after } = await import('next/server')
  // after() only works inside a request; outside one (scripts, the cron run itself) skip.
  try {
    after(async () => {
      kicked = false
    // Short delay so the request's own transaction has committed its jobs.
      await new Promise((r) => setTimeout(r, 300))
      await runQueuedJobs({ budgetMs: 50_000, maxJobs: 20 }).catch((err) => console.error('[jobs] inline run failed', (err as Error).message))
    })
  } catch {
    kicked = false
  }
}
