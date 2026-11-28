import Link from 'next/link'
import { KnowledgeTabs } from '@/components/tabs'

import { BookOpen as BookOpenIcon, Sparkles } from 'lucide-react'
import { generateBriefAction } from '@/app/actions/workspace'
import { AutoRefresh } from '@/components/auto-refresh'
import { ReviewStatusBadge } from '@/components/claims'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many } from '@/lib/db'
import { listBriefs, pendingJobs } from '@/lib/queries'
import { formatRelative } from '@/lib/utils'

export const metadata = { title: 'Context briefs' }

export default async function BriefsPage() {
  const data = await tenantTx('viewer', async (c, ctx) => ({
    areas: await many<{ id: string; name: string; description: string; decisions: number; assumptions: number; documents: number }>(
      c,
      `select a.id, a.name, a.description,
              (select count(*)::int from decisions d where d.area_id = a.id) as decisions,
              (select count(*)::int from assumptions s where s.area_id = a.id) as assumptions,
              (select count(*)::int from documents d where d.area_id = a.id) as documents
       from product_areas a order by a.name`,
    ),
    briefs: await listBriefs(c),
    jobs: await pendingJobs(c, ['brief.draft']),
    canEdit: hasRole(ctx.role, 'editor'),
  }))
  const generating = new Set(data.jobs.map((j) => String(j.payload.areaId)))
  return (
    <>
      {generating.size > 0 ? <AutoRefresh /> : null}
      <PageHeader icon={BookOpenIcon} title="Knowledge" description="Human-approved learnings from experiments, histories of each product area, and the AI drafts waiting for review." />
      <KnowledgeTabs />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {data.areas.map((a) => {
          const latest = data.briefs.find((b) => b.area_id === a.id && b.status === 'published')
          const draft = data.briefs.find((b) => b.area_id === a.id && b.status === 'draft')
          return (
            <Card key={a.id} className="flex flex-col">
              <CardHeader>
                <CardTitle>{a.name}</CardTitle>
                <CardDescription>{a.description || 'No description.'}</CardDescription>
              </CardHeader>
              <CardContent className="mt-auto flex flex-col gap-3">
                <p className="text-xs text-muted-foreground">
                  {a.decisions} decisions · {a.assumptions} assumptions · {a.documents} sources
                </p>
                {latest ? (
                  <Link href={`/briefs/${latest.id}`} className="text-sm text-primary hover:underline">
                    Read brief (published {formatRelative(latest.published_at!)})
                  </Link>
                ) : null}
                {draft ? (
                  <Link href={`/briefs/${draft.id}`} className="text-sm font-medium text-warning-foreground hover:underline">
                    Draft awaiting review
                  </Link>
                ) : null}
                {data.canEdit ? (
                  <form action={generateBriefAction}>
                    <input type="hidden" name="areaId" value={a.id} />
                    <Button type="submit" variant={latest ? 'outline' : 'default'} size="sm" className="w-full" disabled={generating.has(a.id)}>
                      <Sparkles /> {generating.has(a.id) ? 'Generating…' : latest ? 'Regenerate brief' : 'Generate history brief'}
                    </Button>
                  </form>
                ) : null}
              </CardContent>
            </Card>
          )
        })}
      </div>
      {data.briefs.length > 0 ? (
        <div className="mt-10">
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">All briefs</h2>
          <div className="flex flex-col divide-y rounded-xl border bg-card">
            {data.briefs.map((b) => (
              <Link key={b.id} href={`/briefs/${b.id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/30">
                <span className="font-medium">{b.title}</span>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-muted-foreground">{formatRelative(b.created_at)}</span>
                  <ReviewStatusBadge status={b.status} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </>
  )
}
