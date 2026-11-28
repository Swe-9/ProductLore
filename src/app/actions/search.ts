'use server'

import { tenantTx } from '@/lib/auth/session'
import { many } from '@/lib/db'

export interface SearchHit {
  kind: 'decision' | 'assumption' | 'source'
  id: string
  title: string
  sub: string | null
  href: string
}

/** Quick search for the command palette. Runs under RLS, so results never cross workspaces. */
export async function searchEverythingAction(raw: string): Promise<SearchHit[]> {
  const q = raw.trim().slice(0, 100)
  if (q.length < 2) return []
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return tenantTx('viewer', async (c) => {
    const decisions = await many<{ id: string; title: string; sub: string | null }>(
      c,
      `select id, title, nullif(left(choice, 90), '') as sub from decisions where title ilike $1 or choice ilike $1 or rationale ilike $1 order by decided_at desc nulls last limit 5`,
      [like],
    )
    const assumptions = await many<{ id: string; title: string; sub: string | null }>(
      c,
      `select id, statement as title, status as sub from assumptions where statement ilike $1 order by review_date limit 4`,
      [like],
    )
    const sources = await many<{ id: string; title: string; sub: string | null }>(
      c,
      `select id, title, source_type::text as sub from documents where title ilike $1 or content ilike $1 order by ingested_at desc limit 5`,
      [like],
    )
    return [
      ...decisions.map((d) => ({ kind: 'decision' as const, ...d, href: `/decisions/${d.id}` })),
      ...assumptions.map((a) => ({ kind: 'assumption' as const, ...a, sub: a.sub?.replace('_', ' ') ?? null, href: `/assumptions/${a.id}` })),
      ...sources.map((s) => ({ kind: 'source' as const, ...s, href: `/sources/${s.id}` })),
    ]
  }).catch(() => [])
}
