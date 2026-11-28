import { notFound } from 'next/navigation'
import { Mic } from 'lucide-react'
import { LiveRoom, Proposals } from './room'
import { PageHeader } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { getMeeting } from '@/lib/services/meetings'
import { formatRelative } from '@/lib/utils'
import { isUuid } from '@/lib/validation'

export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const data = await tenantTx('viewer', async (c, ctx) => ({ m: await getMeeting(c, id), canEdit: hasRole(ctx.role, 'editor') }))
  const m = data.m
  if (!m) notFound()
  return (
    <>
      <PageHeader
        icon={Mic}
        title={m.title}
        description={
          <>
            {m.status === 'live' ? 'Live now' : `Ended ${formatRelative(m.ended_at ?? m.started_at)}`}
            {m.attendees.length ? ` · ${m.attendees.join(', ')}` : ''}
            {m.created_by_name ? ` · started by ${m.created_by_name}` : ''}
          </>
        }
      />
      {m.status === 'live' ? <LiveRoom id={m.id} initial={m.transcript} canEdit={data.canEdit} /> : <Proposals meeting={m} canEdit={data.canEdit} />}
    </>
  )
}
