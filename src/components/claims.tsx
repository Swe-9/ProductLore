'use client'

import Link from 'next/link'
import { useId, useState } from 'react'
import { Mic, ExternalLink, FileText, GitBranch, Lightbulb, Quote, Ruler, Target } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tooltip } from '@/components/ui/overlay'
import type { Confidence, ValidatedCitation, ValidatedClaim } from '@/lib/citations/validate'
import { cn, formatDate } from '@/lib/utils'

/**
 * All model output and source text is rendered as React text nodes only.
 * Links are restricted to http(s) URLs validated server-side, opened with
 * rel="noopener noreferrer nofollow".
 */

export function ConfidenceBadge({ confidence, className }: { confidence: Confidence | null | undefined; className?: string }) {
  if (!confidence) return null
  const variant = confidence.label === 'high' ? 'success' : confidence.label === 'medium' ? 'warning' : 'destructive'
  const bars = confidence.label === 'high' ? 3 : confidence.label === 'medium' ? 2 : 1
  return (
    <Tooltip content={`Evidence-calibrated: quote support, retrieval relevance and corroboration across sources (${confidence.score.toFixed(2)}). The model can only lower it, never raise it.`}>
      <Badge variant={variant} className={cn('cursor-help gap-1.5', className)}>
        <span className="flex items-end gap-px" aria-hidden>
          {[1, 2, 3].map((b) => (
            <span key={b} className={cn('w-[3px] rounded-sm bg-current', b <= bars ? 'opacity-100' : 'opacity-25')} style={{ height: 3 + b * 2 }} />
          ))}
        </span>
        <span className="capitalize">{confidence.label}</span>
        <span className="tabular-nums">{Math.round(confidence.score * 100)}%</span>
      </Badge>
    </Tooltip>
  )
}

export const SOURCE_LABEL: Record<string, string> = {
  slack: 'Slack',
  gdrive: 'Google Drive',
  jira: 'Jira',
  linear: 'Linear',
  notion: 'Notion',
  confluence: 'Confluence',
  meeting: 'Meeting',
  upload: 'Upload',
  decision: 'Decision log',
  learning: 'Learning',
  metric: 'Metric',
  experiment: 'Experiment',
  assumption: 'Assumption',
}

/** Brand-ish marks for the main sources (simple, recognisable, no external assets). */
export function SourceIcon({ kind, className }: { kind: string; className?: string }) {
  const cls = cn('size-3.5 shrink-0', className)
  if (kind === 'slack')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden>
        <rect x="3" y="10" width="8" height="4" rx="2" fill="#36C5F0" />
        <rect x="10" y="3" width="4" height="8" rx="2" fill="#2EB67D" />
        <rect x="13" y="10" width="8" height="4" rx="2" fill="#ECB22E" />
        <rect x="10" y="13" width="4" height="8" rx="2" fill="#E01E5A" />
      </svg>
    )
  if (kind === 'gdrive')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden>
        <path d="M8 3h8l6 10h-8z" fill="#FFBA00" />
        <path d="M2 13 8 3l4 7-6 11z" fill="#00AC47" />
        <path d="M6 21l4-8h12l-4 8z" fill="#2684FC" />
      </svg>
    )
  if (kind === 'jira')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden>
        <path d="M12 2 2 12l4 4 6-6 6 6 4-4z" fill="#2684FF" />
        <path d="m12 10-4 4 4 4 4-4z" fill="#0052CC" />
      </svg>
    )
  if (kind === 'linear')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden>
        <circle cx="12" cy="12" r="10" fill="#5E6AD2" />
        <path d="M6 13.5 10.5 18M6 10l8 8M7.5 7l9.5 9.5M10 6l8 8" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    )
  if (kind === 'notion')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="3" fill="#fff" stroke="#111" strokeWidth="1.6" />
        <path d="M8.5 16.5v-9l7 9v-9" stroke="#111" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
      </svg>
    )
  if (kind === 'confluence')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden>
        <path d="M3 17c3-4 6-5 9-3s6 1 9-3" stroke="#2684FF" strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d="M3 8c3 4 6 5 9 3s6-1 9 3" stroke="#0052CC" strokeWidth="3" fill="none" strokeLinecap="round" />
      </svg>
    )
  if (kind === 'meeting') return <Mic className={cn(cls, 'text-primary')} />
  if (kind === 'decision') return <GitBranch className={cn(cls, 'text-primary')} />
  if (kind === 'learning') return <Lightbulb className={cn(cls, 'text-success')} />
  if (kind === 'metric') return <Ruler className={cn(cls, 'text-info')} />
  if (kind === 'assumption') return <Target className={cn(cls, 'text-warning-foreground')} />
  return <FileText className={cn(cls, 'text-muted-foreground')} />
}

function internalHref(c: ValidatedCitation): string | null {
  if (c.documentId) return `/sources/${c.documentId}`
  if (c.kind === 'decision' && c.entityId) return `/decisions/${c.entityId}`
  if (c.kind === 'learning' && c.entityId) return `/library/${c.entityId}`
  if (c.kind === 'assumption' && c.entityId) return `/assumptions/${c.entityId}`
  return null
}

export function CitationCard({ citation, index, active, id }: { citation: ValidatedCitation; index?: number; active?: boolean; id?: string }) {
  const href = internalHref(citation)
  const kind = citation.sourceType === 'metric' ? 'metric' : citation.sourceType && SOURCE_LABEL[citation.sourceType] ? citation.sourceType : citation.kind
  const label = SOURCE_LABEL[kind] ?? kind
  return (
    <div
      id={id}
      className={cn(
        'group/cite relative rounded-xl border bg-muted/25 p-3 text-sm transition-all duration-300',
        active ? 'border-primary/50 bg-accent/60 shadow-md ring-4 ring-primary/10' : 'hover:border-primary/25 hover:bg-muted/40',
      )}
    >
      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {index !== undefined ? <span className="grid size-5 place-items-center rounded-md bg-card font-mono text-[10px] font-semibold text-foreground ring-1 ring-border">{index}</span> : null}
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <SourceIcon kind={kind} />
          {label}
        </span>
        <span className="text-muted-foreground" aria-hidden>·</span>
        {href ? (
          <Link href={href} className="min-w-0 truncate underline-offset-2 hover:text-foreground hover:underline">
            {citation.title}
          </Link>
        ) : (
          <span className="min-w-0 truncate">{citation.title}</span>
        )}
        {citation.author ? <span>· {citation.author}</span> : null}
        {citation.date ? <span>· {formatDate(citation.date)}</span> : null}
        {citation.url ? (
          <a href={citation.url} target="_blank" rel="noopener noreferrer nofollow" className="ml-auto inline-flex items-center gap-0.5 rounded px-1 opacity-70 transition hover:bg-card hover:text-foreground hover:opacity-100">
            Open <ExternalLink className="size-3" />
          </a>
        ) : null}
      </div>
      <blockquote className="flex gap-2 border-l-2 border-primary/30 pl-2.5 text-foreground/90">
        <Quote className="mt-0.5 size-3.5 shrink-0 text-primary/60" />
        <span className="leading-relaxed">{citation.quote}</span>
      </blockquote>
    </div>
  )
}

/** Index of the first citation number for each claim (citations are numbered consecutively). */
export function citationStarts(claims: ValidatedClaim[], startIndex = 1): number[] {
  const out: number[] = []
  claims.reduce((n, c) => {
    out.push(n)
    return n + c.citations.length
  }, startIndex)
  return out
}

/**
 * Claims with numbered citation chips. Hovering or clicking a chip highlights
 * (and scrolls to) the quoted source it refers to.
 */
export function ClaimList({ claims, startIndex = 1, compact }: { claims: ValidatedClaim[]; startIndex?: number; compact?: boolean }) {
  const starts = citationStarts(claims, startIndex)
  const [active, setActive] = useState<number | null>(null)
  // Stable across server and client render (a random id caused hydration mismatches).
  const scope = useId().replace(/[^a-zA-Z0-9]/g, '')
  return (
    <ol className="stagger flex flex-col gap-3">
      {claims.map((claim, i) => {
        const first = starts[i]!
        return (
          <li key={i} style={{ '--i': i } as React.CSSProperties} className={cn('flex flex-col gap-2.5', !compact && 'rounded-2xl border bg-card p-4 shadow-xs')}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-[15px] leading-relaxed">
                {claim.text}
                {claim.citations.map((_, j) => {
                  const n = first + j
                  return (
                    <button
                      key={n}
                      type="button"
                      onMouseEnter={() => setActive(n)}
                      onMouseLeave={() => setActive(null)}
                      onFocus={() => setActive(n)}
                      onBlur={() => setActive(null)}
                      onClick={() => document.getElementById(`cite-${scope}-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
                      className={cn(
                        'ml-1 inline-grid h-[18px] min-w-[18px] cursor-pointer place-items-center rounded-md px-1 align-[2px] font-mono text-[10px] font-semibold transition',
                        active === n ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary hover:bg-primary/20',
                      )}
                      aria-label={`Citation ${n}`}
                    >
                      {n}
                    </button>
                  )
                })}
              </p>
              <ConfidenceBadge confidence={claim.confidence} />
            </div>
            <div className="flex flex-col gap-2">
              {claim.citations.map((c, j) => (
                <CitationCard key={j} citation={c} index={first + j} active={active === first + j} id={`cite-${scope}-${first + j}`} />
              ))}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function ReviewStatusBadge({ status }: { status: string }) {
  if (status === 'published')
    return (
      <Badge variant="success" dot>
        Published
      </Badge>
    )
  if (status === 'rejected')
    return (
      <Badge variant="destructive" dot>
        Rejected
      </Badge>
    )
  return (
    <Badge variant="warning" dot>
      Draft · needs review
    </Badge>
  )
}

export function AssumptionStatusBadge({ status }: { status: string }) {
  const map: Record<string, { v: 'success' | 'warning' | 'destructive' | 'muted' | 'secondary' | 'info'; l: string }> = {
    active: { v: 'info', l: 'Active' },
    at_risk: { v: 'warning', l: 'At risk' },
    validated: { v: 'success', l: 'Validated' },
    invalidated: { v: 'destructive', l: 'Invalidated' },
  }
  const m = map[status] ?? { v: 'muted', l: status }
  return (
    <Badge variant={m.v} dot>
      {m.l}
    </Badge>
  )
}

export function SourceTypeBadge({ type }: { type: string }) {
  return (
    <Badge variant="outline" className="gap-1.5">
      <SourceIcon kind={type} />
      {SOURCE_LABEL[type] ?? type}
    </Badge>
  )
}
