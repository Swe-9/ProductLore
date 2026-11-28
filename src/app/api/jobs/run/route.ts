import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { runQueuedJobs } from '@/lib/jobs/serverless'

export const dynamic = 'force-dynamic'
// Vercel: allow up to 60 s; the runner stops itself before that.
export const maxDuration = 60

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const a = Buffer.from(got)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Processes queued background jobs (indexing, AI drafts, meeting extraction,
 * connector syncs, the assumption watcher). Called by Vercel Cron with
 * `Authorization: Bearer $CRON_SECRET`, or by any scheduler/uptime pinger.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const r = await runQueuedJobs({ budgetMs: 50_000, maxJobs: 50, schedule: true })
  return NextResponse.json({ ok: true, ...r })
}
