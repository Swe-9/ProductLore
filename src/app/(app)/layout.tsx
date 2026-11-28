import { Suspense } from 'react'
import { AppShell } from '@/components/app-shell'
import { ProductTour } from '@/components/product-tour'
import { isDemoExplorer } from '@/lib/auth/demo'
import { PeopleProvider } from '@/components/ui/overlay'
import { avatarUrl } from '@/lib/avatars'
import { workerStatus } from '@/lib/jobs/heartbeat'
import { ShortcutsProvider } from '@/components/quick-log'
import { hasRole, requireWorkspace, tenantOf } from '@/lib/auth/session'
import { withTenant } from '@/lib/db'
import { workspaceTemplates } from '@/lib/seed/templates'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireWorkspace()
  const counts = await withTenant(tenantOf(ctx), async (c) => {
    const r = await c.query<{ flags: number; drafts: number; unread: number; sources: number; areas: { id: string; name: string }[]; people: { id: string; name: string; v: string }[] }>(
      `select (select count(*)::int from assumption_flags where status = 'open') as flags,
              (select count(*)::int from learnings where status = 'draft') + (select count(*)::int from briefs where status = 'draft') as drafts,
              (select count(*)::int from notifications where user_id = $1 and read_at is null) as unread,
              (select count(*)::int from documents) + (select count(*)::int from connectors) as sources,
              coalesce((select json_agg(json_build_object('id', id, 'name', name) order by name) from product_areas), '[]'::json) as areas,
              coalesce((select json_agg(json_build_object('id', u.id, 'name', u.name, 'v', u.avatar_updated_at) order by u.name)
                        from memberships m join users u on u.id = m.user_id where u.avatar is not null), '[]'::json) as people`,
      [ctx.user.id],
    )
    return r.rows[0]!
  })
  // Admins are told when nothing is processing uploads, AI drafts or the watcher.
  const worker = hasRole(ctx.role, 'admin') ? await workerStatus().catch(() => null) : null
  const workerDown = worker ? !worker.running && (worker.queued > 0 || worker.lastBeatAt !== null || process.env.NODE_ENV === 'production') : false
  const people = counts.people.map((p) => ({ id: p.id, name: p.name, avatarUrl: avatarUrl(p.id, p.v) }))
  return (
    <PeopleProvider people={people}>
    <ShortcutsProvider canEdit={hasRole(ctx.role, 'editor')} areas={counts.areas}>
      <AppShell
        user={{ name: ctx.user.name, email: ctx.user.email, avatarUrl: ctx.user.avatarUrl }}
        role={ctx.role}
        workspace={{ name: ctx.workspace.name, slug: ctx.workspace.slug }}
        memberships={ctx.memberships}
        templates={workspaceTemplates()}
        counts={{ flags: counts.flags, drafts: counts.drafts, unread: counts.unread, nosources: counts.sources === 0 ? 1 : 0 }}
        workerDown={workerDown ? { queued: worker?.queued ?? 0, lastBeatAt: worker?.lastBeatAt ?? null } : null}
      >
        {children}
      </AppShell>
      <Suspense fallback={null}>
        <ProductTour autoStart={isDemoExplorer(ctx.user.email)} />
      </Suspense>
    </ShortcutsProvider>
    </PeopleProvider>
  )
}
