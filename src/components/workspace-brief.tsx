'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useTransition } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, RefreshCw, Sparkles } from 'lucide-react'
import { refreshWorkspaceSummaryAction } from '@/app/actions/workspace'
import { Tooltip } from '@/components/ui/overlay'
import type { StoredSummary } from '@/lib/services/workspace-summary'
import { cn, formatRelative } from '@/lib/utils'

const KIND = {
  progress: { icon: CheckCircle2, cls: 'text-success bg-success/10', label: 'Progress' },
  risk: { icon: AlertTriangle, cls: 'text-warning-foreground bg-warning/15', label: 'Risk' },
  next: { icon: ArrowRight, cls: 'text-info bg-info/10', label: 'Next' },
} as const

/**
 * AI brief of the workspace, derived from the dashboard's own records. Renders
 * the cached version instantly and regenerates once in the background when
 * the data has changed (never blocks the page, never loops).
 */
export function WorkspaceBrief({ initial, stale }: { initial: StoredSummary | null; stale: boolean }) {
  const [summary, setSummary] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const tried = useRef(false)
  const refresh = () =>
    start(async () => {
      const r = await refreshWorkspaceSummaryAction()
      if (r.summary) setSummary(r.summary)
      setError(r.error ?? null)
    })
  useEffect(() => {
    if (stale && !tried.current) {
      tried.current = true
      refresh()
    }
  }, [stale])

  const ai = summary && !summary.provider.startsWith('local')
  return (
    <section className="relative overflow-hidden rounded-2xl border bg-card shadow-xs animate-fade-up">
      <div className="absolute inset-y-0 left-0 w-1.5 bg-brand" />
      <div className="flex flex-col gap-4 p-5 pl-6 lg:flex-row lg:items-start lg:gap-8">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span className="grid size-5 place-items-center rounded-md bg-brand">
              <Sparkles className="size-3 text-white" />
            </span>
            Project brief
            {pending ? <span className="font-normal normal-case tracking-normal">· updating…</span> : summary ? <span className="font-normal normal-case tracking-normal">· {ai ? 'AI summary' : 'auto summary'} · <span suppressHydrationWarning>{formatRelative(summary.generatedAt)}</span></span> : null}
          </div>
          {summary ? (
            <>
              <h2 className="font-display text-xl font-bold leading-snug tracking-tight">{summary.headline}</h2>
              <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-muted-foreground">{summary.summary}</p>
            </>
          ) : (
            <div className="flex flex-col gap-2 pt-1">
              <div className="skeleton h-5 w-2/3" />
              <div className="skeleton h-3.5 w-full max-w-2xl" />
              <div className="skeleton h-3.5 w-4/5 max-w-xl" />
            </div>
          )}
          {error ? <p className="mt-2 text-xs text-destructive">{error}</p> : null}
        </div>
        {summary && summary.highlights.length ? (
          <ul className="flex shrink-0 flex-col gap-1.5 lg:w-[380px]">
            {summary.highlights.map((h, i) => {
              const k = KIND[h.kind]
              const href = summary.links[h.sourceId]
              const body = (
                <span className="flex items-start gap-2.5">
                  <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-md', k.cls)}>
                    <k.icon className="size-3" />
                  </span>
                  <span className="text-[13px] leading-snug">{h.text}</span>
                </span>
              )
              return (
                <li key={i}>
                  {href ? (
                    <Link href={href} className="block rounded-lg px-2 py-1.5 transition hover:bg-accent/60">
                      {body}
                    </Link>
                  ) : (
                    <div className="px-2 py-1.5">{body}</div>
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}
        <Tooltip content="Regenerate from the latest dashboard data">
          <button
            type="button"
            onClick={refresh}
            disabled={pending}
            aria-label="Refresh brief"
            className="absolute right-3 top-3 grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', pending && 'animate-spin')} />
          </button>
        </Tooltip>
      </div>
    </section>
  )
}
