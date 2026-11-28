'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { BookOpen, Database, History, FlaskConical, GitBranch, Inbox, LayoutDashboard, Lightbulb, MessageCircleQuestion, Mic, Settings, SquareKanban, Target, Shuffle } from 'lucide-react'
import { cn } from '@/lib/utils'

/** One colour per section of the app (classes defined in globals.css). */
export type Tone = 'coral' | 'sun' | 'mint' | 'sky' | 'grape' | 'berry' | 'slate'

export interface NavItem {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  key?: string
  badgeKey?: 'flags' | 'drafts' | 'nosources' | 'unread'
  tone?: Tone
  /** Short line shown in the command palette and as the page's section hint. */
  hint?: string
}

/**
 * Navigation, organised by what you are doing:
 *   Today    : where you start every day
 *   Lore     : the product memory itself (why, what we assumed, what we learned)
 *   Build    : planning and running the work
 *   Workspace: inputs, history and settings
 * One entry per area; related pages are tabs inside it. `match` lists the
 * routes that light up the entry.
 */
export const NAV_GROUPS: { label: string | null; items: (NavItem & { match?: string[] })[] }[] = [
  {
    label: 'Today',
    items: [
      { href: '/dashboard', label: 'Home', icon: LayoutDashboard, key: 'H', tone: 'coral', hint: 'Your daily overview' },
      { href: '/ask', label: 'Ask why', icon: MessageCircleQuestion, key: '/', tone: 'berry', hint: 'Cited answers from your sources' },
      { href: '/notifications', label: 'Inbox', icon: Inbox, badgeKey: 'unread', tone: 'sky', hint: 'Mentions and alerts' },
    ],
  },
  {
    label: 'Lore',
    items: [
      { href: '/decisions', label: 'Decisions', icon: GitBranch, key: 'D', tone: 'coral', hint: 'What we chose, and why' },
      { href: '/assumptions', label: 'Assumptions', icon: Target, badgeKey: 'flags', key: 'A', tone: 'sun', hint: 'What we believe, watched for decay' },
      { href: '/experiments', label: 'Experiments', icon: FlaskConical, key: 'E', tone: 'mint', hint: 'Predicted vs actual' },
      { href: '/library', label: 'Knowledge', icon: BookOpen, badgeKey: 'drafts', key: 'L', tone: 'grape', match: ['/library', '/briefs', '/review'], hint: 'Retros, briefs and reviews' },
    ],
  },
  {
    label: 'Build',
    items: [
      { href: '/tasks', label: 'Work', icon: SquareKanban, key: 'K', tone: 'sky', match: ['/tasks', '/cycles', '/timeline'], hint: 'Board, cycles and roadmap' },
      { href: '/meetings', label: 'Meetings', icon: Mic, key: 'M', tone: 'berry', hint: 'Live notes that become decisions' },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { href: '/sources', label: 'Sources', icon: Database, badgeKey: 'nosources', key: 'S', tone: 'mint', hint: 'Slack, Drive, Jira and uploads' },
      { href: '/activity', label: 'Activity', icon: History, key: 'Y', tone: 'slate', hint: 'Everything that changed' },
      { href: '/settings', label: 'Settings', icon: Settings, tone: 'slate', hint: 'Workspace, people and AI' },
    ],
  },
]

/** The nav entry (and its colour) for a path, used by page headers and the breadcrumb. */
export function navItemFor(path: string) {
  return NAV_GROUPS.flatMap((g) => g.items).find((n) => (n.match ?? [n.href]).some((m) => path === m || path.startsWith(`${m}/`)))
}

/** Logo mark: an open book of lore with a spark. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('size-8 shrink-0', className)} aria-hidden>
      <defs>
        <linearGradient id="productlore-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f0643c" />
          <stop offset="1" stopColor="#e23c7c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill="url(#productlore-logo)" />
      <path d="M11 24c7-3 15-2.5 21 2v22c-6-4-14-4.5-21-2z" fill="#fff" />
      <path d="M53 24c-7-3-15-2.5-21 2v22c6-4 14-4.5 21-2z" fill="#fff" fillOpacity=".82" />
      <path d="M46 7l1.9 4.6L52.5 13.5 47.9 15.4 46 20l-1.9-4.6-4.6-1.9 4.6-1.9z" fill="#ffd34d" className="origin-[46px_13.5px] group-hover:animate-wiggle" />
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('group inline-flex items-center gap-2.5', className)}>
      <LogoMark className="drop-shadow-sm transition-transform duration-300 group-hover:-rotate-6" />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[19px] font-bold tracking-tight">
          Product<span className="text-primary">lore</span>
        </span>
        <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">the why behind it</span>
      </span>
    </span>
  )
}

const TIPS = [
  { k: 'D', text: 'Press D anywhere to log a decision. Paste a Slack thread and AI drafts it for you.' },
  { k: '/', text: 'Press / to ask “why did we…?”. Every answer quotes its source.' },
  { k: '⌘K', text: 'Press ⌘K to search everything or jump to any page.' },
  { k: 'G A', text: 'Press G then A to see which assumptions are at risk.' },
  { k: '?', text: 'Press ? to see every keyboard shortcut.' },
]

/** Small rotating tip at the foot of the sidebar: a different one each day, click for the next. */
function TipCard() {
  const [i, setI] = useState(() => new Date().getDate() % TIPS.length)
  const tip = TIPS[i]!
  return (
    <button
      type="button"
      onClick={() => setI((i + 1) % TIPS.length)}
      className="group mt-4 w-full cursor-pointer rounded-xl border border-dashed border-primary/30 bg-card/60 p-3 text-left transition hover:border-primary/60 hover:bg-card"
      aria-label="Show another tip"
    >
      <span className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] text-primary">
          <Lightbulb className="size-3.5 group-hover:animate-wiggle" /> Pro tip
        </span>
        <Shuffle className="size-3 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
      </span>
      <span suppressHydrationWarning className="mt-1.5 block text-[12px] leading-snug text-muted-foreground">{tip.text}</span>
    </button>
  )
}

export function Sidebar({ counts, onNavigate }: { counts: { flags: number; drafts: number; nosources: number; unread: number }; onNavigate?: () => void }) {
  const path = usePathname()
  return (
    <>
      <nav className="flex flex-col gap-5" aria-label="Main">
        {NAV_GROUPS.map((g, gi) => (
          <div key={gi} className="flex flex-col gap-0.5">
            {g.label ? <p className="px-3 pb-1.5 font-display text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground/80">{g.label}</p> : null}
            {g.items.map((item) => {
              const active = (item.match ?? [item.href]).some((m) => path === m || path.startsWith(`${m}/`))
              const count = item.badgeKey ? counts[item.badgeKey] : 0
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  data-tour={`nav-${item.href.slice(1)}`}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    `tone-${item.tone ?? 'slate'} group relative flex items-center gap-2.5 rounded-xl px-2 py-[5px] text-[13.5px] transition-all`,
                    active ? 'bg-card font-semibold text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground',
                  )}
                >
                  <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg transition-transform group-hover:-rotate-6 group-hover:scale-105', active ? 'tone-solid shadow-sm' : 'tone-chip')}>
                    <item.icon className="size-[15px]" />
                  </span>
                  <span className="flex-1">{item.label}</span>
                  {item.badgeKey === 'nosources' ? (
                    count > 0 ? <span className="rounded-full bg-warning/20 px-1.5 text-[10px] font-semibold leading-4 text-warning-foreground animate-pulse-ring">connect</span> : null
                  ) : count > 0 ? (
                    <span className={cn('min-w-5 rounded-full px-1.5 text-center text-[10px] font-bold leading-[18px] tabular-nums', item.badgeKey === 'flags' ? 'bg-warning/25 text-warning-foreground' : 'tone-chip')}>{count}</span>
                  ) : item.key ? (
                    <kbd className="hidden rounded border bg-card px-1 font-mono text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 lg:inline">
                      {item.key === '/' || item.key === 'H' ? (item.key === 'H' ? 'G H' : '/') : `G ${item.key}`}
                    </kbd>
                  ) : null}
                </Link>
              )
            })}
          </div>
        ))}
      </nav>
      <TipCard />
    </>
  )
}
