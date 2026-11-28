import { ArrowDown, ArrowUp, Check, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { MetricRow } from '@/lib/queries'

function fmt(v: number | null, unit: string) {
  if (v === null || v === undefined) return '—'
  const n = Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
  return unit === '%' ? `${n}%` : unit ? `${n} ${unit}` : n
}

export function MetricsTable({ metrics }: { metrics: MetricRow[] }) {
  if (metrics.length === 0) return <p className="text-sm text-muted-foreground">No metrics recorded.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="pb-2 font-medium">Metric</th>
            <th className="pb-2 font-medium">Baseline</th>
            <th className="pb-2 font-medium">Predicted</th>
            <th className="pb-2 font-medium">Actual</th>
            <th className="pb-2 font-medium">Result</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => {
            const met = m.actual === null ? null : m.direction === 'increase' ? m.actual >= m.predicted : m.actual <= m.predicted
            return (
              <tr key={m.id} className="border-t">
                <td className="py-2.5">
                  <span className="flex items-center gap-1.5">
                    {m.direction === 'increase' ? <ArrowUp className="size-3.5 text-muted-foreground" /> : <ArrowDown className="size-3.5 text-muted-foreground" />}
                    {m.name}
                  </span>
                </td>
                <td className="py-2.5 text-muted-foreground">{fmt(m.baseline, m.unit)}</td>
                <td className="py-2.5">{fmt(m.predicted, m.unit)}</td>
                <td className="py-2.5 font-medium">{fmt(m.actual, m.unit)}</td>
                <td className="py-2.5">
                  {met === null ? (
                    <Badge variant="muted">pending</Badge>
                  ) : met ? (
                    <Badge variant="success">
                      <Check className="size-3" /> met
                    </Badge>
                  ) : (
                    <Badge variant="destructive">
                      <X className="size-3" /> missed
                    </Badge>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
