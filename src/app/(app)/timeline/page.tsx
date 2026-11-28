import { WorkTabs } from '@/components/tabs'
import { SquareKanban, CheckCircle2, Diamond, FlaskConical, Loader } from 'lucide-react'
import { ProjectTimeline } from '@/components/timeline'
import { Card } from '@/components/ui/card'
import { PageHeader, Stat } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { RecordActions } from '@/components/record-actions'
import { loadTimeline } from '@/lib/timeline'

export const metadata = { title: 'Roadmap' }

export default async function TimelinePage() {
  const { t, canEdit } = await tenantTx('viewer', async (c, ctx) => ({ t: await loadTimeline(c), canEdit: hasRole(ctx.role, 'editor') }))
  const items = t.lanes.flatMap((l) => l.items)
  const work = items.filter((i) => i.kind !== 'decision')
  const done = work.filter((i) => i.status === 'completed').length
  const running = work.filter((i) => i.status === 'running').length
  const decisions = items.filter((i) => i.kind === 'decision').length
  return (
    <>
      <PageHeader icon={SquareKanban} title="Work" description="Plan and track the work: every task links to the decision behind it, organised into cycles and laid out on the roadmap." actions={<RecordActions target="timeline" id={null} title="the roadmap" canShare={canEdit} exportable={false} />} />
      <WorkTabs />
      <p className="-mt-2 mb-4 text-xs text-muted-foreground">Drag a bar to move it, or drag its right edge to change the end date. Tasks appear here once they have a start or due date.</p>
      <section className="stagger mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          <Stat key="c" label="Completion" value={work.length ? `${Math.round((done / work.length) * 100)}%` : '–'} sub={`${done} of ${work.length} experiments & launches done`} icon={CheckCircle2} tone="success" />,
          <Stat key="r" label="In progress" value={running} sub="Running right now" icon={Loader} tone="info" />,
          <Stat key="p" label="Planned" value={work.length - done - running} sub="Not started yet" icon={FlaskConical} />,
          <Stat key="d" label="Decisions" value={decisions} sub="Milestones on the timeline" icon={Diamond} tone="brand" />,
        ].map((n, i) => (
          <Card key={i} className="p-5" style={{ '--i': i } as React.CSSProperties}>
            {n}
          </Card>
        ))}
      </section>
      <ProjectTimeline lanes={t.lanes} from={t.from} to={t.to} today={t.today} editable={canEdit} />
    </>
  )
}
