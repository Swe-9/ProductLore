'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

/**
 * Pill tabs that group related pages under one sidebar entry (for example
 * Work: Board / Cycles / Roadmap). The active pill takes the section colour.
 */
export function SectionTabs({ tabs }: { tabs: { href: string; label: string; count?: number }[] }) {
  const path = usePathname()
  return (
    <nav className="-mt-3 mb-6 inline-flex max-w-full gap-1 overflow-x-auto rounded-2xl border bg-card/80 p-1 shadow-xs" aria-label="Section">
      {tabs.map((t) => {
        const active = path === t.href || path.startsWith(`${t.href}/`)
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm transition',
              active ? 'tone-solid font-semibold shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {t.label}
            {t.count ? <span className={cn('rounded-full px-1.5 text-[10px] font-bold tabular-nums', active ? 'bg-white/25 text-white' : 'tone-chip')}>{t.count}</span> : null}
          </Link>
        )
      })}
    </nav>
  )
}
