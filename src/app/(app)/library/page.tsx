import Link from 'next/link'
import { KnowledgeTabs } from '@/components/tabs'
import { Search, BookOpenIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { EmptyState, PageHeader } from '@/components/ui/misc'
import { tenantTx } from '@/lib/auth/session'
import { searchLearnings } from '@/lib/queries'
import { formatDate } from '@/lib/utils'

export const metadata = { title: 'Learning library' }

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams
  const rows = await tenantTx('viewer', (c) => searchLearnings(c, q))
  return (
    <>
      <PageHeader icon={BookOpenIcon} title="Knowledge" description="Human-approved learnings from experiments, histories of each product area, and the AI drafts waiting for review." />
      <KnowledgeTabs />
      <form className="mb-6 flex gap-2">
        <Input name="q" defaultValue={q} placeholder="Search learnings - e.g. activation, pricing, churn" className="max-w-md" />
        <Button type="submit" variant="outline">
          <Search /> Search
        </Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState icon={BookOpenIcon}
          title={q ? `No published learnings match “${q}”` : 'No published learnings yet'}
          description={q ? 'Try fewer or different words. Only human-approved learnings are searchable.' : 'Open a completed experiment, click “Draft retro with AI”, then approve it in the review queue.'}
          action={
            q ? null : (
              <Button asChild size="sm" variant="outline">
                <Link href="/experiments">Go to experiments</Link>
              </Button>
            )
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((l) => (
            <Link key={l.id} href={`/library/${l.id}`}>
              <Card className="h-full transition-colors hover:bg-accent/30">
                <CardContent className="flex h-full flex-col gap-2 p-5">
                  <div className="flex flex-wrap gap-2">
                    {l.area_name ? <Badge variant="muted">{l.area_name}</Badge> : null}
                    <Badge variant="outline">{l.origin === 'ai' ? 'AI-drafted, human-approved' : 'Human-written'}</Badge>
                  </div>
                  <p className="font-medium">{l.title}</p>
                  <p className="line-clamp-3 text-sm text-muted-foreground">{l.summary}</p>
                  <p className="mt-auto text-xs text-muted-foreground">
                    Published {formatDate(l.published_at)} · approved by {l.reviewer_name ?? '—'}
                  </p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  )
}
