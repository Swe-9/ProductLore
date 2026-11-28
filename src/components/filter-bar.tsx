'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { Loader2, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * URL-driven filter bar: live search (debounced) and chip filters. Keeps state
 * in the query string so views are shareable and the server does the filtering.
 */
export function FilterBar({
  searchKey = 'q',
  placeholder = 'Search…',
  chips,
  className,
  right,
}: {
  searchKey?: string
  placeholder?: string
  chips?: { key: string; options: { value: string; label: string; count?: number }[] }[]
  className?: string
  right?: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [pending, start] = useTransition()
  const [q, setQ] = useState(params.get(searchKey) ?? '')
  const first = useRef(true)

  const push = (mut: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(params.toString())
    mut(p)
    const s = p.toString()
    start(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }))
  }

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const t = setTimeout(() => push((p) => (q.trim() ? p.set(searchKey, q.trim()) : p.delete(searchKey))), 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  return (
    <div className={cn('mb-5 flex flex-wrap items-center gap-2 animate-fade-up', className)}>
      <div className="relative w-full max-w-xs">
        {pending ? <Loader2 className="absolute left-3 top-2.5 size-4 animate-spin text-muted-foreground" /> : <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-9 w-full rounded-lg border border-input bg-card pl-9 pr-8 text-sm shadow-xs outline-none transition placeholder:text-muted-foreground hover:border-primary/30 focus:border-primary/60 focus:ring-4 focus:ring-ring/15"
        />
        {q ? (
          <button type="button" onClick={() => setQ('')} className="absolute right-2 top-2 cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Clear search">
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      {chips?.map((group) => {
        const current = params.get(group.key) ?? ''
        return (
          <div key={group.key} role="radiogroup" className="flex flex-wrap items-center gap-1 rounded-lg border bg-card p-0.5 shadow-xs">
            {group.options.map((o) => {
              const active = current === o.value
              return (
                <button
                  key={o.value || 'all'}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => push((p) => (o.value ? p.set(group.key, o.value) : p.delete(group.key)))}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] transition',
                    active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {o.label}
                  {o.count !== undefined ? <span className={cn('rounded px-1 text-[10px] tabular-nums', active ? 'bg-black/20' : 'bg-muted')}>{o.count}</span> : null}
                </button>
              )
            })}
          </div>
        )
      })}
      {right ? <div className="ml-auto flex items-center gap-2">{right}</div> : null}
    </div>
  )
}
