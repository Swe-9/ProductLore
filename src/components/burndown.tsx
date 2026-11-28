/** Burndown chart (SVG, no chart library): ideal line vs actual remaining points. */
export function Burndown({ points, total, height = 200 }: { points: { day: string; ideal: number; remaining: number | null }[]; total: number; height?: number }) {
  const W = 640
  const H = height
  const pad = { l: 34, r: 12, t: 12, b: 26 }
  const n = Math.max(1, points.length - 1)
  const max = Math.max(1, total)
  const x = (i: number) => pad.l + (i / n) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b)
  const actual = points.map((p, i) => (p.remaining === null ? null : `${x(i)},${y(p.remaining)}`)).filter(Boolean)
  const ticks = [0, Math.round(max / 2), max]
  const labelEvery = Math.max(1, Math.ceil(points.length / 7))
  const last = [...points].reverse().find((p) => p.remaining !== null)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Burndown: ${last?.remaining ?? total} of ${total} points remaining`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeDasharray="3 4" />
          <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted-foreground)">
            {t}
          </text>
        </g>
      ))}
      {points.map((p, i) =>
        (i % labelEvery === 0 && points.length - 1 - i >= labelEvery / 2) || i === points.length - 1 ? (
          <text key={p.day} x={x(i)} y={H - 6} textAnchor={i === points.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'} fontSize="11" fill="var(--muted-foreground)">
            {new Date(`${p.day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}
          </text>
        ) : null,
      )}
      <polyline points={points.map((p, i) => `${x(i)},${y(p.ideal)}`).join(' ')} fill="none" stroke="var(--muted-foreground)" strokeOpacity="0.5" strokeWidth="1.5" strokeDasharray="5 5" />
      {actual.length ? (
        <>
          <polygon points={`${pad.l},${y(0)} ${actual.join(' ')} ${actual.at(-1)!.split(',')[0]},${y(0)}`} fill="var(--primary)" fillOpacity="0.08" />
          <polyline points={actual.join(' ')} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinejoin="round" />
          {points.map((p, i) => (p.remaining === null ? null : <circle key={p.day} cx={x(i)} cy={y(p.remaining)} r="3" fill="var(--primary)" />))}
        </>
      ) : null}
    </svg>
  )
}
