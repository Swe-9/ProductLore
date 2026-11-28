import { FlaskConicalIcon } from 'lucide-react'
import { ExperimentForm } from '../experiment-form'
import { PageHeader } from '@/components/ui/misc'
import { pageTx } from '@/lib/auth/session'
import { listAreas, listDecisions, listMembers } from '@/lib/queries'

export const metadata = { title: 'New experiment' }

export default async function NewExperimentPage() {
  const data = await pageTx('editor', async (c, ctx) => ({ members: await listMembers(c), areas: await listAreas(c), decisions: await listDecisions(c), userId: ctx.user.id }))
  return (
    <>
      <PageHeader icon={FlaskConicalIcon} title="New experiment or launch" />
      <ExperimentForm members={data.members} areas={data.areas} decisions={data.decisions} currentUserId={data.userId} />
    </>
  )
}
