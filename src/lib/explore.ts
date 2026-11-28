/**
 * Public "Explore" showroom of the demo workspaces.
 *
 * Only the seeded demo workspaces are ever read here (looked up by their fixed
 * names *and* their demo owner accounts, so a user cannot make their own
 * workspace public by naming it "... (Demo)"). Only titles, statuses, dates
 * and short public text are returned: no sources' full content, no member
 * emails, no settings, no keys.
 */
import 'server-only'
import { many, maybeOne, withOwner } from '@/lib/db'
import { DEMO_WORKSPACES } from '@/lib/seed/seed'

export interface ExploreWorkspace {
  key: string
  name: string
  tagline: string
  areas: string[]
  counts: { decisions: number; assumptions: number; atRisk: number; experiments: number; running: number; sources: number; learnings: number }
  owner: { name: string; email: string }
  logins: { name: string; email: string; role: string }[]
  decisions: { title: string; status: string; date: string | null; area: string | null; choice: string }[]
  assumptions: { statement: string; status: string; confidence: number }[]
  experiments: { title: string; status: string; start: string | null; end: string | null; met: number; measured: number }[]
  learnings: { title: string; summary: string }[]
  sources: { title: string; type: string; date: string | null }[]
  brief: { headline: string; summary: string } | null
}

export async function loadExplore(): Promise<ExploreWorkspace[]> {
  const out: ExploreWorkspace[] = []
  for (const w of DEMO_WORKSPACES) {
    const owner = w.users.find((u) => u.role === 'owner')!
    const data = await withOwner(async (c) => {
      const ws = await maybeOne<{ id: string }>(
        c,
        `select w.id from workspaces w join memberships m on m.workspace_id = w.id and m.role = 'owner' join users u on u.id = m.user_id
         where w.name = $1 and u.email = $2 limit 1`,
        [w.name, owner.email],
      )
      if (!ws) return null
      const id = ws.id
      const counts = (await maybeOne<ExploreWorkspace['counts']>(
        c,
        `select (select count(*)::int from decisions where workspace_id = $1) as decisions,
                (select count(*)::int from assumptions where workspace_id = $1 and status in ('active','at_risk')) as assumptions,
                (select count(*)::int from assumptions where workspace_id = $1 and status = 'at_risk') as "atRisk",
                (select count(*)::int from experiments where workspace_id = $1) as experiments,
                (select count(*)::int from experiments where workspace_id = $1 and status = 'running') as running,
                (select count(*)::int from documents where workspace_id = $1) as sources,
                (select count(*)::int from learnings where workspace_id = $1 and status = 'published') as learnings`,
        [id],
      ))!
      return {
        counts,
        areas: (await many<{ name: string }>(c, `select name from product_areas where workspace_id = $1 and name <> 'General' order by name`, [id])).map((a) => a.name),
        decisions: await many<ExploreWorkspace['decisions'][number]>(
          c,
          `select d.title, d.status, d.decided_at::text as date, a.name as area, left(d.choice, 220) as choice
           from decisions d left join product_areas a on a.id = d.area_id where d.workspace_id = $1 order by d.decided_at desc nulls last limit 12`,
          [id],
        ),
        assumptions: await many<ExploreWorkspace['assumptions'][number]>(
          c,
          `select statement, status, confidence from assumptions where workspace_id = $1 order by (status = 'at_risk') desc, (status = 'invalidated') desc, updated_at desc limit 8`,
          [id],
        ),
        experiments: await many<ExploreWorkspace['experiments'][number]>(
          c,
          `select e.title, e.status, e.start_date::text as start, e.end_date::text as end,
                  (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null
                     and ((m.direction = 'increase' and m.actual >= m.predicted) or (m.direction = 'decrease' and m.actual <= m.predicted))) as met,
                  (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null) as measured
           from experiments e where e.workspace_id = $1 order by e.start_date nulls last`,
          [id],
        ),
        learnings: await many<ExploreWorkspace['learnings'][number]>(c, `select title, left(summary, 260) as summary from learnings where workspace_id = $1 and status = 'published' limit 3`, [id]),
        sources: await many<ExploreWorkspace['sources'][number]>(
          c,
          `select title, source_type::text as type, source_created_at::text as date from documents where workspace_id = $1 and risk_score < 0.7 order by source_created_at desc nulls last limit 8`,
          [id],
        ),
        brief: (await maybeOne<{ content: { headline: string; summary: string } }>(c, `select content from workspace_summaries where workspace_id = $1`, [id]))?.content ?? null,
      }
    })
    if (!data) continue
    out.push({
      key: w.key,
      name: w.name.replace(' (Demo)', ''),
      tagline: '',
      owner: { name: owner.name, email: owner.email },
      logins: w.users.map((u) => ({ name: u.name, email: u.email, role: u.role })),
      ...data,
      brief: data.brief ? { headline: data.brief.headline, summary: data.brief.summary } : null,
    })
  }
  return out
}
