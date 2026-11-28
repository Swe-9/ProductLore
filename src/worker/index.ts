/**
 * Background worker: `npm run worker`.
 * Runs alongside the web app (scale horizontally - SKIP LOCKED makes it safe).
 */
import { configuredProviderName } from '@/lib/ai/llm'
import { closePool, withOwner } from '@/lib/db'
import { env } from '@/lib/env'
import { startSocketMode } from '@/lib/integrations/slack/socket'
import { claimJobs } from '@/lib/jobs/queue'
import { HEARTBEAT_EVERY_MS, beat, retire } from '@/lib/jobs/heartbeat'
import { WORKER_ID, runJob, scheduleRecurring } from '@/lib/jobs/runner'

const e = env()
// The zero-install local database (PGlite) runs one transaction at a time across
// all connections, so concurrent jobs would wait on each other forever. Real
// Postgres (Docker / managed) uses WORKER_CONCURRENCY as configured.
const localDb = /@(127\.0\.0\.1|localhost):5432[0-9]\b/.test(e.DATABASE_URL)
const concurrency = localDb ? 1 : e.WORKER_CONCURRENCY
let stopping = false
let active = 0
let done = 0

async function loop() {
  while (!stopping) {
    try {
      const free = concurrency - active
      if (free > 0) {
        const jobs = await withOwner((c) => claimJobs(c, WORKER_ID, free))
        for (const job of jobs) {
          active++
          // runJob never rejects (failures are recorded) and is time-boxed, so the slot always frees up.
          runJob(job)
            .catch((err) => console.error('[worker] job runner error', (err as Error).message))
            .finally(() => {
              active--
              done++
            })
        }
        if (jobs.length > 0) continue
      }
    } catch (err) {
      console.error('[worker] poll error', (err as Error).message)
    }
    await new Promise((r) => setTimeout(r, e.WORKER_POLL_MS))
  }
}

async function scheduler() {
  while (!stopping) {
    try {
      await scheduleRecurring({ watchIntervalMinutes: e.WATCH_INTERVAL_MINUTES, syncIntervalMinutes: e.CONNECTOR_SYNC_INTERVAL_MINUTES })
    } catch (err) {
      console.error('[worker] scheduler error', (err as Error).message)
    }
    await new Promise((r) => setTimeout(r, 60_000))
  }
}

/** Tells the web app this worker is alive (Settings and Home warn when it is not). */
async function heartbeat() {
  while (!stopping) {
    await beat(WORKER_ID, concurrency, done).catch((err) => console.error('[worker] heartbeat failed', (err as Error).message))
    await new Promise((r) => setTimeout(r, HEARTBEAT_EVERY_MS))
  }
}

async function shutdown() {
  if (stopping) return
  stopping = true
  slack?.stop()
  console.log('[worker] shutting down, waiting for active jobs...')
  const deadline = Date.now() + 30_000
  while (active > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200))
  await retire(WORKER_ID)
  await closePool()
  process.exit(0)
}

// Last-resort guards: one failed job or dropped connection must not stop the
// worker for everyone. Jobs record their own failures; this only logs.
process.on('unhandledRejection', (err) => console.error('[worker] unhandled rejection', (err as Error)?.message ?? err))
process.on('uncaughtException', (err) => console.error('[worker] uncaught exception', err.message))
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

console.log(`[worker] ${WORKER_ID} started (concurrency ${concurrency}${localDb ? ', local PGlite database' : ''}, LLM ${configuredProviderName()}${e.LLM_PROVIDER === 'auto' ? ' (auto)' : ''})`)
if (configuredProviderName() === 'local') console.log('[worker] No GEMINI_API_KEY set: using the offline extractive provider. Get a free key at https://aistudio.google.com/apikey')
const slack = e.SLACK_APP_TOKEN ? startSocketMode() : null
if (!slack) console.log('[worker] SLACK_APP_TOKEN not set: Slack /decision runs only via HTTP (/api/slack/*) if configured.')
void loop()
void scheduler()
void heartbeat()
