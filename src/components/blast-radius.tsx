import Link from 'next/link'
import { BookOpen, FileText, FlaskConical, GitBranch, ListChecks, Radar, Target, Users } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Ring } from '@/components/ui/misc'
import type { BlastNode, BlastResult } from '@/lib/services/blast-radius'
import { cn } from '@/lib/utils'

const ICON = { decision: GitBranch, assumption: Target, experiment: FlaskConical, task: ListChecks, learning: BookOpen, document: FileText }
const SEV = {
  high: 'border-l-destructive bg-destructive/[0.03]',
  medium: 'border-l-warning bg-warning/[0.03]',
  low: 'border-l-border',
}
const SEV_DOT = { high: 'bg-destructive', medium: 'bg-warning', low: 'bg-muted-foreground/40' }

function label(score: number) {
  return score >= 60 ? 'Wide impact' : score >= 30 ? 'Moderate impact' : score > 0 ? 'Contained' : 'Isolated'
}

/**
 * "What breaks if this changes?" panel. Rings of impact by distance:
 * direct dependents first, then second- and third-order effects.
 */
export function BlastRadius({ r, compact }: { r: BlastResult; compact?: boolean }) {
  const rings = [1, 2, 3].map((d) => r.nodes.filter((n) => n.depth === d)).filter((x) => x.length)
  const s = r.summary
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2">
          <Radar className="size-4 text-primary" /> Blast radius
        </CardTitle>
        <p className="text-xs text-muted-foreground">What is affected if this {r.root.kind} changes or turns out wrong.</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-center gap-4 rounded-xl border bg-muted/20 p-3">
          <Ring value={1 - s.score / 100} size={56} stroke={5} label={String(s.score)} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{label(s.score)}</p>
            <p className="text-xs text-muted-foreground">
              {s.total === 0
                ? 'Nothing else depends on this yet.'
                : [
                    s.decisions && `${s.decisions} decision${s.decisions === 1 ? '' : 's'}`,
                    s.assumptions && `${s.assumptions} assumption${s.assumptions === 1 ? '' : 's'}`,
                    s.experiments && `${s.experiments} experiment${s.experiments === 1 ? '' : 's'}`,
                    s.openTasks && `${s.openTasks} open task${s.openTasks === 1 ? '' : 's'}`,
                    s.learnings && `${s.learnings} learning${s.learnings === 1 ? '' : 's'}`,
                    s.sources && `${s.sources} source${s.sources === 1 ? '' : 's'}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </p>
            {s.people.length ? (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Users className="size-3" /> Tell: {s.people.slice(0, 5).join(', ')}
              </p>
            ) : null}
          </div>
        </div>
        {rings.map((ring, i) => (
          <div key={i}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{i === 0 ? 'Directly affected' : i === 1 ? 'Second-order' : 'Third-order'}</p>
            <ul className="flex flex-col gap-1.5">
              {(compact ? ring.slice(0, 6) : ring).map((n) => (
                <NodeRow key={n.key} n={n} />
              ))}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

function NodeRow({ n }: { n: BlastNode }) {
  const I = ICON[n.kind]
  return (
    <li>
      <Link href={n.href} className={cn('flex items-start gap-2.5 rounded-lg border border-l-[3px] px-2.5 py-2 transition hover:bg-accent/40', SEV[n.severity])}>
        <I className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-snug">{n.title}</span>
          <span className="text-[11px] text-muted-foreground">
            {n.via} · <span className="capitalize">{n.status.replace('_', ' ')}</span>
          </span>
        </span>
        <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', SEV_DOT[n.severity])} />
      </Link>
    </li>
  )
}
