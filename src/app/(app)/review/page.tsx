import Link from 'next/link'
import { KnowledgeTabs } from '@/components/tabs'
import { ArrowRight, BookOpen, Loader2, Map, PartyPopper, Sparkles } from 'lucide-react'
import { AutoRefresh } from '@/components/auto-refresh'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { EmptyState, PageHeader } from '@/components/ui/misc'
import { tenantTx } from '@/lib/auth/session'
import { listDrafts, pendingJobs } from '@/lib/queries'
import { formatRelative } from '@/lib/utils'

export const metadata = { title: 'Review queue' }

export default async function ReviewPage() {
  const data = await tenantTx('viewer', async (c) => ({ drafts: await listDrafts(c), jobs: await pendingJobs(c, ['retro.draft', 'brief.draft']) }))
  const items = [
    ...data.drafts.learnings.map((l) => ({ id: l.id, href: `/library/${l.id}`, kind: 'Retro', icon: BookOpen, title: l.title, sub: l.summary, created: l.created_at, provider: l.provider })),
    ...data.drafts.briefs.map((b) => ({ id: b.id, href: `/briefs/${b.id}`, kind: 'Context brief', icon: Map, title: b.title, sub: b.area_name, created: b.created_at, provider: b.provider })),
  ].sort((a, b) => b.created.localeCompare(a.created))
  return (
    <>
      {data.jobs.length > 0 ? <AutoRefresh /> : null}
      <PageHeader icon={BookOpen} title="Knowledge" description="Human-approved learnings from experiments, histories of each product area, and the AI drafts waiting for review." />
      <KnowledgeTabs drafts={items.length} />
      {data.jobs.length > 0 ? (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-4 py-2.5 text-sm">
          <Loader2 className="size-4 animate-spin text-primary" />
          {data.jobs.length} draft{data.jobs.length > 1 ? 's' : ''} being generated. This page refreshes automatically.
        </div>
      ) : null}
      {items.length === 0 ? (
        <EmptyState
          icon={PartyPopper}
          title="Inbox zero: nothing to review"
          description="AI drafts land here. Draft a retro from a completed experiment, or generate a context brief for a product area."
          action={
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline">
                <Link href="/experiments">Experiments</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/briefs">Context briefs</Link>
              </Button>
            </div>
          }
        />
      ) : (
        <div className="stagger flex flex-col gap-3">
          {items.map((i, n) => (
            <Link key={i.id} href={i.href} className="group" style={{ '--i': n } as React.CSSProperties}>
              <Card className="card-hover border-l-4 border-l-warning">
                <CardContent className="flex items-center gap-4 p-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-warning/12 text-warning-foreground">
                    <i.icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="warning" dot>
                        Needs review
                      </Badge>
                      <span className="text-xs text-muted-foreground">{i.kind}</span>
                    </div>
                    <p className="mt-1 font-medium group-hover:text-primary">{i.title}</p>
                    <p className="line-clamp-1 text-sm text-muted-foreground">{i.sub}</p>
                  </div>
                  <div className="hidden shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground sm:flex">
                    <span>{formatRelative(i.created)}</span>
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="size-3" /> {(i.provider ?? 'ai').split(':')[0]}
                    </span>
                  </div>
                  <span className="hidden items-center gap-1 text-sm font-medium text-primary opacity-0 transition group-hover:opacity-100 md:inline-flex">
                    Review <ArrowRight className="size-4" />
                  </span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  )
}
