import { NextResponse } from 'next/server'
import { pool } from '@/lib/db'
import { workerStatus } from '@/lib/jobs/heartbeat'

export const dynamic = 'force-dynamic'

/** Liveness + DB readiness probe for load balancers / orchestrators. */
export async function GET() {
  try {
    const r = await pool().query<{ ok: number; migrations: number; queued: number }>(
      `select 1 as ok, (select count(*)::int from schema_migrations) as migrations, (select count(*)::int from jobs where status = 'queued') as queued`,
    )
    const w = await workerStatus(pool())
    // The web app is healthy without a worker, but report it so monitoring can alert.
    return NextResponse.json({ status: 'ok', ...r.rows[0], worker: w.serverless ? (w.running ? 'inline' : 'stuck') : w.running ? 'running' : 'down', workers: w.workers, stuckJobs: w.stuckJobs })
  } catch {
    return NextResponse.json({ status: 'error' }, { status: 503 })
  }
}
