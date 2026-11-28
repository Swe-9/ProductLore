/**
 * Background-worker liveness, so the web app can tell people when nothing is
 * processing uploads, AI drafts or the assumption watcher.
 */
import { type Queryable, many, withOwner } from '@/lib/db'

export const HEARTBEAT_EVERY_MS = 15_000
/** A worker is considered down after missing about two heartbeats. */
const STALE_AFTER_S = 40

export async function beat(workerId: string, concurrency: number, jobsDone: number) {
  await withOwner(async (c) => {
    // Forget workers that died without saying goodbye (crash, kill -9).
    await c.query(`delete from worker_heartbeats where beat_at < now() - interval '10 minutes'`)
    await c.query(
      `insert into worker_heartbeats (worker_id, concurrency, jobs_done, version) values ($1, $2, $3, $4)
       on conflict (worker_id) do update set beat_at = now(), concurrency = excluded.concurrency, jobs_done = excluded.jobs_done`,
      [workerId, concurrency, jobsDone, process.env.npm_package_version ?? ''],
    )
  })
}

export async function retire(workerId: string) {
  await withOwner((c) => c.query(`delete from worker_heartbeats where worker_id = $1`, [workerId])).catch(() => undefined)
}

export interface WorkerStatus {
  /** At least one worker reported in the last minute (or jobs run inside requests on serverless hosts). */
  running: boolean
  /** Jobs run inside web requests and a scheduled call (Vercel), not a separate worker. */
  serverless: boolean
  workers: number
  lastBeatAt: string | null
  /** Jobs waiting longer than two minutes (a sign nothing is processing them). */
  stuckJobs: number
  queued: number
}

/** Owner connection only: worker_heartbeats has no tenant access. */
export async function workerStatus(c?: Queryable): Promise<WorkerStatus> {
  const run = async (q: Queryable) => {
    const [w] = await many<{ alive: number; last: string | null }>(
      q,
      `select count(*) filter (where beat_at > now() - make_interval(secs => $1))::int as alive, max(beat_at)::text as last from worker_heartbeats`,
      [STALE_AFTER_S],
    )
    const [j] = await many<{ queued: number; stuck: number }>(
      q,
      `select count(*)::int as queued, count(*) filter (where run_at < now() - interval '2 minutes')::int as stuck from jobs where status = 'queued'`,
    )
    const serverless = process.env.VERCEL === '1' || process.env.PRODUCTLORE_INLINE_JOBS === 'true'
    // On serverless hosts there is no long-running worker; work is healthy while nothing is stuck.
    const running = serverless ? (j?.stuck ?? 0) === 0 : (w?.alive ?? 0) > 0
    return { running, serverless, workers: w?.alive ?? 0, lastBeatAt: w?.last ?? null, stuckJobs: j?.stuck ?? 0, queued: j?.queued ?? 0 }
  }
  return c ? run(c) : withOwner(run)
}
