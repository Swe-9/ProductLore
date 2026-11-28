import { TargetIcon } from 'lucide-react'
import { AssumptionForm } from '../assumption-form'
import { PageHeader } from '@/components/ui/misc'
import { pageTx } from '@/lib/auth/session'
import { listAreas, listMembers } from '@/lib/queries'

export const metadata = { title: 'New assumption' }

export default async function NewAssumptionPage() {
  const data = await pageTx('editor', async (c, ctx) => ({
    members: await listMembers(c),
    areas: await listAreas(c),
    userId: ctx.user.id,
    cadence: (await c.query<{ d: number | null }>(`select (settings->>'reviewCadenceDays')::int as d from workspaces where id = $1`, [ctx.workspace.id])).rows[0]?.d ?? 90,
  }))
  return (
    <>
      <PageHeader icon={TargetIcon} title="New assumption" description="It is checked against all existing evidence as soon as you save it." />
      <AssumptionForm members={data.members} areas={data.areas} currentUserId={data.userId} reviewCadenceDays={data.cadence} />
    </>
  )
}
