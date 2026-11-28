import { AlertTriangle, CheckCircle2, Info, OctagonAlert } from 'lucide-react'
import type * as React from 'react'
import { cn } from '@/lib/utils'

export function Separator({ className }: { className?: string }) {
  return <div role="separator" className={cn('h-px w-full bg-border', className)} />
}

const ALERT = {
  default: { cls: 'border-border bg-muted/50', icon: Info, iconCls: 'text-muted-foreground' },
  info: { cls: 'border-info/25 bg-info/8', icon: Info, iconCls: 'text-info' },
  warning: { cls: 'border-warning/35 bg-warning/10', icon: AlertTriangle, iconCls: 'text-warning-foreground' },
  destructive: { cls: 'border-destructive/30 bg-destructive/8 text-destructive', icon: OctagonAlert, iconCls: 'text-destructive' },
  success: { cls: 'border-success/30 bg-success/8', icon: CheckCircle2, iconCls: 'text-success' },
}

export function Alert({ variant = 'default', className, children, icon = true }: { variant?: keyof typeof ALERT; className?: string; children: React.ReactNode; icon?: boolean }) {
  const a = ALERT[variant]
  return (
    <div role="alert" className={cn('flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm animate-fade-in', a.cls, className)}>
      {icon ? <a.icon className={cn('mt-0.5 size-4 shrink-0', a.iconCls)} /> : null}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * Empty state with an illustrated icon tile. Pass `icon` (a lucide component)
 * for a friendly visual; actions render below.
 */
export function EmptyState({
  title,
  description,
  action,
  icon: Icon,
  className,
}: {
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  icon?: React.ComponentType<{ className?: string }>
  className?: string
}) {
  return (
    <div className={cn('relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border-2 border-dashed tone-border bg-card/60 px-6 py-14 text-center animate-fade-up', className)}>
      <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]" />
      {Icon ? (
        <div className="relative mb-2 grid size-16 place-items-center">
          <span className="tone-bar absolute inset-0 rotate-6 rounded-2xl opacity-25" />
          <span className="tone-chip sticker relative grid size-14 -rotate-3 place-items-center rounded-2xl animate-float">
            <Icon className="size-6" />
          </span>
        </div>
      ) : null}
      <p className="relative font-display text-lg font-bold">{title}</p>
      {description ? <div className="relative max-w-md text-sm text-muted-foreground">{description}</div> : null}
      {action ? <div className="relative mt-3">{action}</div> : null}
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  icon: Icon,
  eyebrow,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  icon?: React.ComponentType<{ className?: string }>
  eyebrow?: React.ReactNode
}) {
  return (
    <div className="mb-7 flex flex-wrap items-start justify-between gap-4 animate-fade-up">
      <div className="flex min-w-0 items-start gap-4">
        {Icon ? (
          <div className="tone-chip sticker mt-0.5 grid size-12 shrink-0 -rotate-3 place-items-center rounded-2xl transition-transform hover:rotate-3">
            <Icon className="size-[22px]" />
          </div>
        ) : null}
        <div className="min-w-0">
          {eyebrow ? <div className="tone-text mb-1 text-xs font-bold uppercase tracking-[0.14em]">{eyebrow}</div> : null}
          <h1 className="font-display text-[1.9rem] font-bold leading-tight tracking-tight">{title}</h1>
          {description ? <div className="mt-1.5 max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</div> : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <div className="w-full overflow-x-auto rounded-xl border bg-card shadow-xs animate-fade-up">
      <table className={cn('w-full text-sm', className)} {...props} />
    </div>
  )
}
export function Th({ className, ...props }: React.ComponentProps<'th'>) {
  return <th className={cn('border-b bg-muted/40 px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground', className)} {...props} />
}
export function Td({ className, ...props }: React.ComponentProps<'td'>) {
  return <td className={cn('border-b px-4 py-3.5 align-top [tr:last-child_&]:border-b-0', className)} {...props} />
}
/** Table row with hover highlight. */
export function Tr({ className, ...props }: React.ComponentProps<'tr'>) {
  return <tr className={cn('group transition-colors hover:bg-accent/40', className)} {...props} />
}

export function Progress({ value, className, tone }: { value: number; className?: string; tone?: 'auto' | 'brand' | 'warning' }) {
  const v = Math.max(0, Math.min(1, value))
  const color = tone === 'brand' ? 'bg-brand' : tone === 'warning' ? 'bg-warning' : v >= 0.6 ? 'bg-success' : v >= 0.4 ? 'bg-warning' : 'bg-destructive'
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)} aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100} role="progressbar">
      <div className={cn('h-full rounded-full transition-[width] duration-700 ease-out', color)} style={{ width: `${v * 100}%` }} />
    </div>
  )
}

/** Circular confidence gauge (SVG). */
export function Ring({ value, size = 44, stroke = 4, label, className }: { value: number; size?: number; stroke?: number; label?: React.ReactNode; className?: string }) {
  const v = Math.max(0, Math.min(1, value))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const color = v >= 0.6 ? 'var(--success)' : v >= 0.4 ? 'var(--warning)' : 'var(--destructive)'
  return (
    <div className={cn('relative inline-grid shrink-0 place-items-center', className)} style={{ width: size, height: size }} role="img" aria-label={`${Math.round(v * 100)}%`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span className="absolute text-[11px] font-semibold tabular-nums">{label ?? `${Math.round(v * 100)}`}</span>
    </div>
  )
}

/** Big number tile used on the dashboard. */
export function Stat({ label, value, sub, icon: Icon, tone = 'brand' }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon: React.ComponentType<{ className?: string }>; tone?: 'brand' | 'warning' | 'success' | 'info' }) {
  const tones = { brand: 'bg-primary/10 text-primary', warning: 'bg-warning/15 text-warning-foreground', success: 'bg-success/12 text-success', info: 'bg-info/10 text-info' }
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-[13px] text-muted-foreground">{label}</p>
        <p className="mt-1 text-[1.75rem] font-semibold leading-none tracking-tight tabular-nums">{value}</p>
        {sub ? <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p> : null}
      </div>
      <div className={cn('grid size-9 place-items-center rounded-lg', tones[tone])}>
        <Icon className="size-[18px]" />
      </div>
    </div>
  )
}

export function SectionTitle({ children, action, className }: { children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-center justify-between gap-2', className)}>
      <h2 className="text-sm font-semibold tracking-tight">{children}</h2>
      {action}
    </div>
  )
}
