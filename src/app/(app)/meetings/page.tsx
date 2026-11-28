import Link from 'next/link'
import { Mic, Radio } from 'lucide-react'
import { StartMeeting } from './start-meeting'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState, PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many } from '@/lib/db'
import { listAreas } from '@/lib/queries'
import { formatRelative } from '@/lib/utils'

export const metadata = { title: 'Meetings' }

export default async function MeetingsPage() {
  const data = await tenantTx('viewer', async (c, ctx) => ({
    meetings: await many<{ id: string; title: string; status: string; started_at: string; attendees: string[]; decisions: number; actions: number; by: string | null; words: number }>(
      c,
      `select m.id, m.title, m.status, m.started_at::text, m.attendees, u.name as by,
              coalesce(jsonb_array_length(m.extracted->'decisions'), 0) as decisions, coalesce(jsonb_array_length(m.extracted->'actionItems'), 0) as actions,
              coalesce(array_length(regexp_split_to_array(trim(m.transcript), '\\s+'), 1), 0) as words
       from meetings m left join users u on u.id = m.created_by order by m.started_at desc limit 50`,
    ),
    areas: (await listAreas(c)).map((a) => ({ id: a.id, name: a.name })),
    canEdit: hasRole(ctx.role, 'editor'),
  }))
  return (
    <>
      <PageHeader icon={Mic} title="Meetings" description="Capture a meeting live or paste the notes. Productlore proposes the decisions, assumptions and action items that were said, with the exact quote, for you to accept." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex flex-col gap-2">
          {data.meetings.length === 0 ? (
            <EmptyState icon={Mic} title="No meetings yet" description="Start one on the right. Live transcription works in Chrome, Edge and Safari; you can always type or paste notes instead." />
          ) : (
            data.meetings.map((m) => (
              <Link key={m.id} href={`/meetings/${m.id}`}>
                <Card className="card-hover">
                  <CardContent className="flex items-center gap-4 p-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">{m.status === 'live' ? <Radio className="size-5 animate-pulse" /> : <Mic className="size-5" />}</span>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 font-medium">
                        {m.title}
                        {m.status === 'live' ? (
                          <Badge variant="destructive" dot>
                            Live
                          </Badge>
                        ) : null}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {formatRelative(m.started_at)}
                        {m.by ? ` · ${m.by}` : ''}
                        {m.attendees.length ? ` · ${m.attendees.join(', ')}` : ''} · {m.words} words
                      </p>
                    </div>
                    {m.status === 'ended' ? (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {m.decisions} decisions · {m.actions} action items
                      </span>
                    ) : null}
                  </CardContent>
                </Card>
              </Link>
            ))
          )}
        </div>
        {data.canEdit ? (
          <Card className="h-fit xl:sticky xl:top-20">
            <CardHeader>
              <CardTitle>Start a meeting</CardTitle>
            </CardHeader>
            <CardContent>
              <StartMeeting areas={data.areas} />
            </CardContent>
          </Card>
        ) : null}
      </div>
    </>
  )
}
