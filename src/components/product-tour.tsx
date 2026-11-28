'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Guided product tour: step-by-step bubbles anchored to real UI elements
 * (found by `data-tour="…"`), with a spotlight on the element. Steps may move
 * between pages. Skip ends it at any step (also Esc); progress is remembered
 * per browser. Started by `?tour=1` (the "Explore the demo" sign-in), or by
 * the "Take the product tour" account-menu item (`productlore:tour` event).
 */
interface Step {
  title: string
  body: string
  /** `data-tour` anchor; omitted = centered card. */
  target?: string
  /** Page the step lives on. */
  path?: string
  side?: 'right' | 'bottom' | 'left' | 'top'
}

const STEPS: Step[] = [
  {
    title: 'Welcome to Productlore',
    body: 'Productlore is your team’s product memory: why decisions were made, which assumptions they rest on, and what you learned. You are signed in as Alex, owner of four sample teams, so every feature is open. This tour takes about a minute.',
  },
  { target: 'workspace-switcher', side: 'right', path: '/dashboard', title: 'Four demo workspaces', body: 'Switch between an analytics SaaS, an AI support agent, a project-management tool and a billing product. Each one is a separate, isolated workspace with its own people and history.' },
  { target: 'home-ask', side: 'bottom', path: '/dashboard', title: 'Ask “why did we…?”', body: 'Ask any question about past decisions. Answers are built only from your Slack, Drive, Jira and meeting sources, and every claim carries a citation and a confidence level. If there is no evidence, Productlore says so.' },
  { target: 'home-timeline', side: 'top', path: '/dashboard', title: 'Timeline', body: 'Experiments, scheduled tasks, cycles and decisions around today. Hover to read any date, use ‹ Today › to move, and drag a bar to reschedule it.' },
  { target: 'home-attention', side: 'left', path: '/dashboard', title: 'Needs attention', body: 'The assumption watcher checks new documents against what you believe. When evidence contradicts an assumption, or a review is overdue, it shows up here and notifies the owner.' },
  { target: 'nav-decisions', side: 'right', path: '/decisions', title: 'Decision log', body: 'Every decision with its context, the options considered, the rationale, the owner and the date, linked to the assumptions and evidence behind it.' },
  { target: 'nav-assumptions', side: 'right', path: '/assumptions', title: 'Assumptions decay', body: 'Each assumption has a confidence that fades over time, a review date and invalidation signals. At-risk assumptions show which decisions and tasks they affect.' },
  { target: 'nav-tasks', side: 'right', path: '/tasks', title: 'Work: board, cycles, roadmap', body: 'Plan the work that follows from decisions. Tabs at the top switch between the board, sprint cycles with burndown, and the roadmap. Tasks can two-way sync with Linear or Jira.' },
  { target: 'nav-meetings', side: 'right', path: '/meetings', title: 'Meetings', body: 'Take live notes in the browser. When the meeting ends, Productlore proposes decisions and tasks from the transcript for you to approve.' },
  { target: 'nav-library', side: 'right', path: '/library', title: 'Knowledge', body: 'Human-approved experiment retros, one-click “history of this area” briefs for new PMs, and the review queue. Nothing AI-drafted is published without a person approving it.' },
  { target: 'nav-activity', side: 'right', path: '/activity', title: 'Activity', body: 'The complete, append-only history of the workspace: who did what and when. Filter by person, period or type.' },
  { target: 'log-decision', side: 'bottom', title: 'Capture in seconds', body: 'Press D anywhere (or use this button) to log a decision. Paste a Slack thread and AI drafts the fields for you to review.' },
  { target: 'search', side: 'bottom', title: 'Jump anywhere', body: 'Press ⌘K / Ctrl+K to search everything or run a command. Press ? for all keyboard shortcuts.' },
  { target: 'account', side: 'bottom', title: 'Your profile', body: 'Set a photo or a professional avatar in Your account. You can replay this tour from this menu at any time.' },
  { title: 'You’re all set', body: 'Explore freely. This is a shared demo, so a few account actions (passwords, deleting workspaces, inviting people) are turned off. Create your own workspace when you are ready.' },
]

const KEY = 'productlore:tour'
type Saved = { step: number; done: boolean }
const read = (): Saved | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
  } catch {
    return null
  }
}
const write = (v: Saved) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(v))
  } catch {
    /* private mode */
  }
}

const PAD = 8
const W = 340

function useMounted() {
  return useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  )
}

export function ProductTour({ autoStart }: { autoStart: boolean }) {
  const router = useRouter()
  const path = usePathname()
  const params = useSearchParams()
  const mounted = useMounted()
  const [step, setStep] = useState<number | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [bubble, setBubble] = useState<{ top: number; left: number; side: Step['side'] | 'center'; arrow: number } | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)

  // Start: ?tour=1 always restarts; the demo account auto-resumes until finished or skipped.
  useEffect(() => {
    const forced = params.get('tour') === '1'
    const saved = read()
    const begin = forced ? 0 : autoStart && !saved?.done ? (saved?.step ?? 0) : null
    if (forced) {
      const url = new URL(window.location.href)
      url.searchParams.delete('tour')
      window.history.replaceState(null, '', url.pathname + url.search)
    }
    if (begin === null) return
    const t = setTimeout(() => setStep(begin), 400)
    return () => clearTimeout(t)
  }, [params, autoStart])

  useEffect(() => {
    const start = () => {
      write({ step: 0, done: false })
      setStep(0)
    }
    window.addEventListener('productlore:tour', start)
    return () => window.removeEventListener('productlore:tour', start)
  }, [])

  const s = step === null ? null : STEPS[step]!

  const end = useCallback((finished: boolean) => {
    write({ step: 0, done: true })
    setStep(null)
    setRect(null)
    if (finished) router.push('/dashboard')
  }, [router])

  const go = useCallback(
    (i: number) => {
      if (i >= STEPS.length) return end(true)
      if (i < 0) return
      write({ step: i, done: false })
      setRect(null)
      setBubble(null)
      setStep(i)
      const target = STEPS[i]!.path
      if (target && target !== path) router.push(target)
    },
    [end, path, router],
  )

  // Locate the anchor (it may appear after a navigation) and keep tracking it.
  useLayoutEffect(() => {
    if (!s) return
    if (s.path && s.path !== path) return
    let raf = 0
    let tries = 0
    const find = () => {
      const el = s.target ? (document.querySelector(`[data-tour="${s.target}"]`) as HTMLElement | null) : null
      if (s.target && !el) {
        if (tries++ < 40) raf = requestAnimationFrame(find)
        else setRect(null) // anchor missing (e.g. narrow screen): fall back to a centered card
        return
      }
      if (el) {
        const r = el.getBoundingClientRect()
        if (r.top < 64 || r.bottom > window.innerHeight - 24) el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })
      }
      const update = () => setRect(el ? el.getBoundingClientRect() : null)
      update()
      const onScroll = () => update()
      window.addEventListener('scroll', onScroll, true)
      window.addEventListener('resize', onScroll)
      cleanup = () => {
        window.removeEventListener('scroll', onScroll, true)
        window.removeEventListener('resize', onScroll)
      }
    }
    let cleanup = () => {}
    raf = requestAnimationFrame(find)
    return () => {
      cancelAnimationFrame(raf)
      cleanup()
    }
  }, [s, path])

  // Position the bubble next to the anchor, flipping sides to stay on screen.
  useLayoutEffect(() => {
    if (!s) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const h = card.current?.offsetHeight ?? 200
    if (!rect || !s.target) {
      setBubble({ top: Math.max(24, vh / 2 - h / 2), left: Math.max(12, vw / 2 - W / 2), side: 'center', arrow: 0 })
      return
    }
    const gap = 14
    const order: Step['side'][] = [s.side ?? 'bottom', 'bottom', 'right', 'left', 'top']
    for (const side of order) {
      let top = 0
      let left = 0
      if (side === 'right') {
        left = rect.right + PAD + gap
        top = rect.top + rect.height / 2 - h / 2
      } else if (side === 'left') {
        left = rect.left - PAD - gap - W
        top = rect.top + rect.height / 2 - h / 2
      } else if (side === 'bottom') {
        top = rect.bottom + PAD + gap
        left = rect.left + rect.width / 2 - W / 2
      } else {
        top = rect.top - PAD - gap - h
        left = rect.left + rect.width / 2 - W / 2
      }
      const fits = left >= 8 && left + W <= vw - 8 && top >= 8 && top + h <= vh - 8
      const cl = Math.min(vw - W - 12, Math.max(12, left))
      const ct = Math.min(vh - h - 12, Math.max(12, top))
      if (fits || side === order.at(-1)) {
        const arrow = side === 'left' || side === 'right' ? Math.min(h - 18, Math.max(18, rect.top + rect.height / 2 - ct)) : Math.min(W - 18, Math.max(18, rect.left + rect.width / 2 - cl))
        setBubble({ top: ct, left: cl, side, arrow })
        return
      }
    }
  }, [rect, s])

  useEffect(() => {
    if (step === null) return
    next.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        end(false)
      } else if (e.key === 'ArrowRight') go(step + 1)
      else if (e.key === 'ArrowLeft') go(step - 1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [step, go, end])

  if (!mounted || step === null || !s) return null
  const waiting = s.target && s.path && s.path !== path
  const hole = rect && s.target ? { x: rect.left - PAD, y: rect.top - PAD, w: rect.width + PAD * 2, h: rect.height + PAD * 2 } : null
  const last = step === STEPS.length - 1

  return createPortal(
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body">
      {/* Dim everything except the highlighted element. */}
      <svg className="absolute inset-0 size-full" aria-hidden onClick={() => undefined}>
        <defs>
          <mask id="tour-hole">
            <rect width="100%" height="100%" fill="white" />
            {hole ? <rect x={hole.x} y={hole.y} width={hole.w} height={hole.h} rx="12" fill="black" className="transition-all duration-300" /> : null}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgb(15 15 30 / 0.55)" mask="url(#tour-hole)" />
      </svg>
      {hole ? <div className="pointer-events-none absolute rounded-xl ring-2 ring-primary shadow-[0_0_0_6px_rgb(99_102_241/0.25)] transition-all duration-300" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} /> : null}

      {!waiting ? (
        <div
          ref={card}
          className={cn('absolute rounded-2xl border bg-popover p-4 text-popover-foreground shadow-2xl transition-[top,left] duration-300', !bubble && 'invisible')}
          style={{ width: W, top: bubble?.top ?? 0, left: bubble?.left ?? 0 }}
        >
          {bubble && bubble.side !== 'center' ? (
            <span
              aria-hidden
              className="absolute size-3 rotate-45 border bg-popover"
              style={
                bubble.side === 'right'
                  ? { left: -7, top: bubble.arrow - 6, borderTopColor: 'transparent', borderRightColor: 'transparent' }
                  : bubble.side === 'left'
                    ? { right: -7, top: bubble.arrow - 6, borderBottomColor: 'transparent', borderLeftColor: 'transparent' }
                    : bubble.side === 'bottom'
                      ? { top: -7, left: bubble.arrow - 6, borderBottomColor: 'transparent', borderRightColor: 'transparent' }
                      : { bottom: -7, left: bubble.arrow - 6, borderTopColor: 'transparent', borderLeftColor: 'transparent' }
              }
            />
          ) : null}
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
              <Compass className="size-3" /> Step {step + 1} of {STEPS.length}
            </span>
            <button type="button" onClick={() => end(false)} className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground" aria-label="Skip the tour">
              Skip tour <X className="size-3.5" />
            </button>
          </div>
          <h2 id="tour-title" className="text-[15px] font-semibold">
            {s.title}
          </h2>
          <p id="tour-body" className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            {s.body}
          </p>
          <div className="mt-4 flex items-center justify-between gap-2">
            <div className="flex gap-1" aria-hidden>
              {STEPS.map((_, i) => (
                <button key={i} type="button" tabIndex={-1} onClick={() => go(i)} className={cn('h-1.5 cursor-pointer rounded-full transition-all', i === step ? 'w-4 bg-primary' : i < step ? 'w-1.5 bg-primary/40' : 'w-1.5 bg-muted-foreground/25')} />
              ))}
            </div>
            <div className="flex gap-1.5">
              {step > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => go(step - 1)}>
                  <ArrowLeft /> Back
                </Button>
              ) : null}
              <Button ref={next} size="sm" variant="brand" onClick={() => go(step + 1)}>
                {last ? (
                  <>
                    <Check /> Finish
                  </>
                ) : step === 0 ? (
                  <>
                    Start tour <ArrowRight />
                  </>
                ) : (
                  <>
                    Next <ArrowRight />
                  </>
                )}
              </Button>
            </div>
          </div>
          {step === 0 ? <p className="mt-3 border-t pt-2.5 text-[11px] text-muted-foreground">Use ← → to move, Esc to skip. Replay it any time from your profile menu.</p> : null}
        </div>
      ) : null}
    </div>,
    document.body,
  )
}
