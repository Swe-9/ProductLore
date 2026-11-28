import { AlertTriangle, AtSign, Building2, Inbox, ListChecks, LogIn, MessageSquare, PartyPopper } from 'lucide-react'
import Link from 'next/link'
import { clearReadNotificationsAction, markNotificationsReadAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState, PageHeader } from '@/components/ui/misc'
import { tenantTx } from '@/lib/auth/session'
import { many } from '@/lib/db'
import { cn, formatRelative } from '@/lib/utils'

export const metadata = { title: 'Inbox' }

const KIND: Record<string, { icon: React.ComponentType<{ className?: string }>; cls: string }> = {
  'account.welcome': { icon: PartyPopper, cls: 'bg-brand text-white' },
  'account.signin': { icon: LogIn, cls: 'bg-info/10 text-info' },
  'workspace.created': { icon: Building2, cls: 'bg-primary/10 text-primary' },
  'comment.mention': { icon: AtSign, cls: 'bg-primary/10 text-primary' },
  'comment.reply': { icon: MessageSquare, cls: 'bg-info/10 text-info' },
  'task.assigned': { icon: ListChecks, cls: 'bg-primary/10 text-primary' },
}

export default async function NotificationsPage() {
  const rows = await tenantTx('viewer', (c, ctx) =>
    many<{ id: string; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string }>(
      c,
      `select n.id, n.kind, n.title, n.body, n.read_at::text, n.created_at::text,
              case
                when m.kind = 'decisions' and not exists (select 1 from decisions where id = m.id::uuid) then null
                when m.kind = 'assumptions' and not exists (select 1 from assumptions where id = m.id::uuid) then null
                when m.kind = 'experiments' and not exists (select 1 from experiments where id = m.id::uuid) then null
                when m.kind = 'library' and not exists (select 1 from learnings where id = m.id::uuid) then null
                when m.kind = 'briefs' and not exists (select 1 from briefs where id = m.id::uuid) then null
                when m.kind = 'meetings' and not exists (select 1 from meetings where id = m.id::uuid) then null
                when m.kind = 'sources' and not exists (select 1 from documents where id = m.id::uuid) then null
                when m.task is not null and not exists (select 1 from tasks where id = m.task::uuid) then null
                else n.link
              end as link
       from notifications n
       left join lateral (select (regexp_match(n.link, '^/(decisions|assumptions|experiments|library|briefs|meetings|sources)/([0-9a-f-]{36})'))[1] as kind,
                                 (regexp_match(n.link, '^/(?:decisions|assumptions|experiments|library|briefs|meetings|sources)/([0-9a-f-]{36})'))[1] as id,
                                 (regexp_match(n.link, '^/tasks\\?open=([0-9a-f-]{36})'))[1] as task) m on true
       where n.user_id = $1 order by n.created_at desc limit 100`,
      [ctx.user.id],
    ),
  )
  return (
    <>
      <PageHeader icon={Inbox}
        title="Inbox"
        actions={
          <>
            <form action={markNotificationsReadAction}>
              <Button variant="outline" type="submit">
                Mark all read
              </Button>
            </form>
            <form action={clearReadNotificationsAction}>
              <Button variant="ghost" type="submit">
                Clear read
              </Button>
            </form>
          </>
        }
      />
      {rows.length === 0 ? (
        <EmptyState icon={Inbox} title="You're all caught up" />
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((n) => {
            const inner = (
              <Card className={cn('transition-colors hover:bg-accent/30', !n.read_at && 'border-primary/40')}>
                <CardContent className="flex items-start justify-between gap-3 p-4">
                  <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', KIND[n.kind]?.cls ?? 'bg-warning/15 text-warning-foreground')}>
                    {(() => {
                      const I = KIND[n.kind]?.icon ?? AlertTriangle
                      return <I className="size-4" />
                    })()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{n.title}</p>
                    <p className="text-sm text-muted-foreground">{n.body}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(n.created_at)}</span>
                </CardContent>
              </Card>
            )
            return n.link && n.link.startsWith('/') ? (
              <Link key={n.id} href={n.link}>
                {inner}
              </Link>
            ) : (
              <div key={n.id}>{inner}</div>
            )
          })}
        </div>
      )}
    </>
  )
}
