import Link from 'next/link'
import { Plus, FlaskConicalIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState, PageHeader, Table, Td, Th } from '@/components/ui/misc'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { listExperiments } from '@/lib/queries'
import { formatDate } from '@/lib/utils'

export const metadata = { title: 'Experiments' }

export default async function ExperimentsPage() {
  const data = await tenantTx('viewer', async (c, ctx) => ({ rows: await listExperiments(c), canEdit: hasRole(ctx.role, 'editor') }))
  return (
    <>
      <PageHeader icon={FlaskConicalIcon}
        title="Experiments & launches"
        description="Record predictions up front, then actuals. Productlore drafts a predicted-vs-actual retro for human review."
        actions={
          data.canEdit ? (
            <Button asChild>
              <Link href="/experiments/new">
                <Plus /> New experiment
              </Link>
            </Button>
          ) : null
        }
      />
      {data.rows.length === 0 ? (
        <EmptyState icon={FlaskConicalIcon}
          title="No experiments or launches yet"
          description="Write down predicted metrics before you ship, then record actuals. Productlore drafts a predicted-vs-actual retro for human review."
          action={
            data.canEdit ? (
              <Button asChild size="sm">
                <Link href="/experiments/new">Create an experiment</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Experiment</Th>
              <Th>Type</Th>
              <Th>Dates</Th>
              <Th>Predicted vs actual</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((e) => (
              <tr key={e.id} className="hover:bg-muted/30">
                <Td className="max-w-md">
                  <Link href={`/experiments/${e.id}`} className="font-medium hover:text-primary">
                    {e.title}
                  </Link>
                  <p className="line-clamp-1 text-xs text-muted-foreground">{e.hypothesis}</p>
                </Td>
                <Td>
                  <Badge variant="outline" className="capitalize">
                    {e.kind}
                  </Badge>
                </Td>
                <Td className="whitespace-nowrap text-xs text-muted-foreground">
                  {formatDate(e.start_date)} → {formatDate(e.end_date)}
                </Td>
                <Td className="text-sm">{e.metrics_measured > 0 ? `${e.metrics_met}/${e.metrics_measured} met` : `${e.metric_count} metric(s), no actuals`}</Td>
                <Td>
                  <Badge variant={e.status === 'completed' ? 'success' : 'secondary'} className="capitalize">
                    {e.status}
                  </Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  )
}
