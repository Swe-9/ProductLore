'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { Command } from 'cmdk'
import { ArrowRight, ChartGantt, FileText, GitBranch, ListChecks, Loader2, Mic, PenLine, Repeat, Search, Target } from 'lucide-react'
import { searchEverythingAction, type SearchHit } from '@/app/actions/search'
import { NAV_GROUPS } from '@/components/sidebar'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

const KIND_ICON = { decision: GitBranch, assumption: Target, source: FileText }

/** ⌘K / Ctrl+K command palette: navigate, act, and search decisions / assumptions / sources. */
export function CommandPalette({ open, onOpenChange, onLogDecision, canEdit }: { open: boolean; onOpenChange: (v: boolean) => void; onLogDecision: () => void; canEdit: boolean }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [pending, start] = useTransition()

  useEffect(() => {
    const q = query.trim()
    if (!open || q.length < 2) return
    const t = setTimeout(() => start(async () => setHits(await searchEverythingAction(q))), 160)
    return () => clearTimeout(t)
  }, [query, open])
  const shownHits = query.trim().length >= 2 ? hits : []

  const go = (href: string) => {
    onOpenChange(false)
    setQuery('')
    router.push(href)
  }
  const run = (fn: () => void) => {
    onOpenChange(false)
    setQuery('')
    fn()
  }

  const item = 'flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground'
  const group = '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[14vh] max-w-xl gap-0 overflow-hidden p-0" hideClose>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command shouldFilter={false} loop className="flex flex-col">
          <div className="flex items-center gap-2 border-b px-4">
            {pending ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : <Search className="size-4 text-muted-foreground" />}
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Search decisions, assumptions, sources… or type a command"
              className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
            />
            <kbd className="rounded border px-1.5 font-mono text-[10px] text-muted-foreground">esc</kbd>
          </div>
          <Command.List className="max-h-[min(60vh,420px)] overflow-y-auto p-2">
            <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">{pending ? 'Searching…' : 'No results.'}</Command.Empty>
            {query.trim().length >= 2 ? (
              <>
                <Command.Group heading="Ask" className={group}>
                  <Command.Item value={`ask ${query}`} onSelect={() => go(`/ask?q=${encodeURIComponent(query)}`)} className={item}>
                    <Search />
                    <span className="flex-1 truncate">
                      Ask why: <span className="font-medium">{query}</span>
                    </span>
                    <ArrowRight />
                  </Command.Item>
                </Command.Group>
                {shownHits.length ? (
                  <Command.Group heading="Results" className={group}>
                    {shownHits.map((h) => {
                      const Icon = KIND_ICON[h.kind]
                      return (
                        <Command.Item key={`${h.kind}-${h.id}`} value={`${h.kind}-${h.id}`} onSelect={() => go(h.href)} className={item}>
                          <Icon />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{h.title}</span>
                            {h.sub ? <span className="block truncate text-xs text-muted-foreground">{h.sub}</span> : null}
                          </span>
                          <span className="text-[11px] capitalize text-muted-foreground">{h.kind}</span>
                        </Command.Item>
                      )
                    })}
                  </Command.Group>
                ) : null}
              </>
            ) : (
              <>
                {canEdit ? (
                  <Command.Group heading="Actions" className={group}>
                    <Command.Item value="log decision" onSelect={() => run(onLogDecision)} className={item}>
                      <PenLine />
                      <span className="flex-1">Log a decision</span>
                      <kbd className="font-mono text-[10px] text-muted-foreground">D</kbd>
                    </Command.Item>
                    <Command.Item value="new assumption" onSelect={() => go('/assumptions/new')} className={item}>
                      <Target />
                      <span className="flex-1">New assumption</span>
                    </Command.Item>
                    <Command.Item value="new task" onSelect={() => go('/tasks?new=1')} className={item}>
                      <ListChecks />
                      <span className="flex-1">New task</span>
                    </Command.Item>
                    <Command.Item value="start meeting" onSelect={() => go('/meetings')} className={item}>
                      <Mic />
                      <span className="flex-1">Start a meeting</span>
                    </Command.Item>
                    <Command.Item value="connect source" onSelect={() => go('/sources/connect')} className={item}>
                      <FileText />
                      <span className="flex-1">Connect a source</span>
                    </Command.Item>
                  </Command.Group>
                ) : null}
                <Command.Group heading="Go to" className={group}>
                  {[...NAV_GROUPS.flatMap((g) => g.items), { href: '/cycles', label: 'Cycles', icon: Repeat }, { href: '/timeline', label: 'Roadmap', icon: ChartGantt }].map((n) => (
                    <Command.Item key={n.href} value={`go ${n.label}`} onSelect={() => go(n.href)} className={item}>
                      <n.icon />
                      <span className="flex-1">{n.label}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              </>
            )}
          </Command.List>
          <div className="flex items-center justify-between gap-2 border-t bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
            <span>
              <kbd className="font-mono">↑↓</kbd> navigate · <kbd className="font-mono">↵</kbd> open
            </span>
            <span>Results respect your workspace permissions</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
