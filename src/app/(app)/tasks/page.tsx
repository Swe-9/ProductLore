import { WorkTabs } from '@/components/tabs'
import { CheckCircle2, Clock, Link2, ListChecks, SquareKanban } from 'lucide-react'
import { TaskBoard } from './board'
import { Card } from '@/components/ui/card'
import { PageHeader, Stat } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { today as appToday } from '@/lib/dates'
import { many } from '@/lib/db'
import { listAreas, listMembers } from '@/lib/queries'
import { listTasks, taskCounts } from '@/lib/services/tasks'
import { isUuid } from '@/lib/validation'

export const metadata = { title: 'Tasks' }

/** Short, stable ticket prefix from the workspace name: "Payments & Billing SaaS" -> "PBS". */
function prefixOf(name: string) {
  const words = name.replace(/\(.*?\)/g, '').match(/[A-Za-z0-9]+/g) ?? ['T']
  return (words.length > 1 ? words.map((w) => w[0]).join('') : words[0]!.slice(0, 3)).toUpperCase().slice(0, 4)
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ open?: string; decision?: string; assumption?: string; title?: string; new?: string }> }) {
  const sp = await searchParams
  const data = await tenantTx('viewer', async (c, ctx) => ({
    tasks: await listTasks(c),
    counts: (await taskCounts(c))!,
    members: (await listMembers(c)).map((m) => ({ id: m.id, name: m.name })),
    areas: (await listAreas(c)).map((a) => ({ id: a.id, name: a.name })),
    decisions: (await many<{ id: string; name: string }>(c, `select id, title as name from decisions order by decided_at desc nulls last`)),
    assumptions: (await many<{ id: string; name: string }>(c, `select id, statement as name from assumptions where status <> 'invalidated' order by updated_at desc`)),
    experiments: (await many<{ id: string; name: string }>(c, `select id, title as name from experiments order by start_date desc nulls first`)),
    canEdit: hasRole(ctx.role, 'editor'),
    name: ctx.workspace.name,
    me: ctx.user.id,
    cycles: await many<{ id: string; name: string }>(c, `select id, name || case when status = 'active' then ' (active)' else '' end as name from cycles where status <> 'completed' order by start_date`),
  }))
  const today = appToday()
  const newFrom = sp.new === '1' ? {} : isUuid(sp.decision ?? '') || isUuid(sp.assumption ?? '') ? { decisionId: isUuid(sp.decision ?? '') ? sp.decision : undefined, assumptionId: isUuid(sp.assumption ?? '') ? sp.assumption : undefined, title: sp.title?.slice(0, 200) } : null
  return (
    <>
      <PageHeader icon={SquareKanban} title="Work" description="Plan and track the work: every task links to the decision behind it, organised into cycles and laid out on the roadmap." />
      <WorkTabs />
      <section className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          <Stat key="o" label="Open" value={data.counts.open} sub="Not done or cancelled" icon={ListChecks} />,
          <Stat key="d" label="Done this week" value={data.counts.done_7d} sub="Completed in the last 7 days" icon={CheckCircle2} tone="success" />,
          <Stat key="v" label="Overdue" value={data.counts.overdue} sub="Past their due date" icon={Clock} tone={data.counts.overdue ? 'warning' : 'brand'} />,
          <Stat key="b" label="Blocked" value={data.counts.blocked} sub="Waiting on another task" icon={Link2} tone="info" />,
        ].map((n, i) => (
          <Card key={i} className="p-4">
            {n}
          </Card>
        ))}
      </section>
      <TaskBoard
        tasks={data.tasks}
        cycles={data.cycles}
        me={data.me}
        members={data.members}
        areas={data.areas}
        decisions={data.decisions}
        assumptions={data.assumptions}
        experiments={data.experiments}
        canEdit={data.canEdit}
        prefix={prefixOf(data.name)}
        today={today}
        initialOpen={isUuid(sp.open ?? '') ? sp.open : null}
        newFrom={newFrom}
      />
    </>
  )
}
