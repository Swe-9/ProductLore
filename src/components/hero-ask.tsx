'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { Kbd } from '@/components/ui/dialog'

/** Hero "ask why" box: submitting jumps to the Ask page with the question pre-run. */
export function HeroAsk({ suggestions }: { suggestions: string[] }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const go = (text: string) => {
    const t = text.trim()
    if (t.length >= 3) router.push(`/ask?q=${encodeURIComponent(t)}&run=1`)
  }
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          go(q)
        }}
        className="group flex items-center gap-2 rounded-2xl border bg-card p-1.5 pl-4 shadow-md transition focus-within:border-primary/50 focus-within:ring-4 focus-within:ring-ring/15"
      >
        <Sparkles className="size-[18px] shrink-0 text-primary" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Why did we…?"
          aria-label="Ask why"
          className="h-10 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <span className="hidden text-xs text-muted-foreground sm:inline">
          <Kbd>↵</Kbd>
        </span>
        <button type="submit" disabled={q.trim().length < 3} className="grid size-10 cursor-pointer place-items-center rounded-xl bg-brand text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40" aria-label="Ask">
          <ArrowRight className="size-4" />
        </button>
      </form>
      {suggestions.length ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => go(s)}
              className="cursor-pointer rounded-full border bg-card/80 px-3 py-1 text-xs text-muted-foreground shadow-xs backdrop-blur transition hover:-translate-y-px hover:border-primary/40 hover:text-foreground"
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
