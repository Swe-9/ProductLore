import { GitBranchIcon } from 'lucide-react'
import { notFound } from 'next/navigation'
import { DecisionForm } from '../../decision-form'
import { PageHeader } from '@/components/ui/misc'
import { pageTx } from '@/lib/auth/session'
import { getDecision, linkedAssumptionsForDecision, listAreas, listAssumptions, listMembers } from '@/lib/queries'
import { isUuid } from '@/lib/validation'

export const metadata = { title: 'Edit decision' }

export default async function EditDecisionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const data = await pageTx('editor', async (c, ctx) => ({
    decision: await getDecision(c, id),
    linked: await linkedAssumptionsForDecision(c, id),
    members: await listMembers(c),
    areas: await listAreas(c),
    assumptions: await listAssumptions(c),
    userId: ctx.user.id,
  }))
  if (!data.decision) notFound()
  return (
    <>
      <PageHeader icon={GitBranchIcon} title="Edit decision" />
      <DecisionForm
        decision={{ ...data.decision, assumptionIds: data.linked.map((a) => a.id) }}
        members={data.members}
        areas={data.areas}
        assumptions={data.assumptions}
        currentUserId={data.userId}
      />
    </>
  )
}
