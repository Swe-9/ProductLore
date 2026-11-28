import { GitBranchIcon } from 'lucide-react'
import { DecisionForm } from '../decision-form'
import { PageHeader } from '@/components/ui/misc'
import { pageTx } from '@/lib/auth/session'
import { listAreas, listAssumptions, listMembers } from '@/lib/queries'

export const metadata = { title: 'Log decision' }

export default async function NewDecisionPage() {
  const data = await pageTx('editor', async (c, ctx) => ({
    members: await listMembers(c),
    areas: await listAreas(c),
    assumptions: await listAssumptions(c),
    userId: ctx.user.id,
  }))
  return (
    <>
      <PageHeader icon={GitBranchIcon} title="Log a decision" description="Capture it while the context is fresh." />
      <DecisionForm members={data.members} areas={data.areas} assumptions={data.assumptions} currentUserId={data.userId} />
    </>
  )
}
