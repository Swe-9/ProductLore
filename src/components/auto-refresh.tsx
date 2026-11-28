'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

/**
 * Soft-refreshes the server page while background jobs are running, so drafts
 * appear without a manual reload. Never loops forever: it backs off
 * (2.5s, 4s, 6s, ... up to 15s), pauses while the tab is hidden, and stops
 * after `maxMinutes` even if a job looks stuck.
 */
export function AutoRefresh({ intervalMs = 2500, maxMinutes = 3 }: { intervalMs?: number; maxMinutes?: number }) {
  const router = useRouter()
  const started = useRef(0)
  useEffect(() => {
    started.current = Date.now()
    let delay = intervalMs
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      if (Date.now() - started.current > maxMinutes * 60_000) return
      if (document.visibilityState === 'visible') router.refresh()
      delay = Math.min(15_000, Math.round(delay * 1.5))
      timer = setTimeout(tick, delay)
    }
    timer = setTimeout(tick, delay)
    return () => clearTimeout(timer)
  }, [router, intervalMs, maxMinutes])
  return null
}
