'use client'

import { useActionState } from 'react'
import { ArrowRight, Compass, Loader2 } from 'lucide-react'
import { exploreDemoAction } from '@/app/actions/auth'
import type { FormState } from '@/lib/actions'

/**
 * "Explore the demo" on the sign-in and sign-up pages: one click opens the
 * shared demo account (owner of all four demo workspaces) and starts the
 * guided product tour, which can be skipped at any time.
 */
export function ExploreDemoButton({ compact = false }: { compact?: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(exploreDemoAction, {})
  return (
    <form action={action}>
      <button
        type="submit"
        disabled={pending}
        className="group flex w-full cursor-pointer items-center gap-3 rounded-xl border border-primary/25 bg-gradient-to-r from-primary/[0.09] via-primary/[0.04] to-transparent px-3.5 py-3 text-left shadow-xs transition hover:-translate-y-px hover:border-primary/45 hover:shadow-md disabled:opacity-70"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-white shadow-sm">{pending ? <Loader2 className="size-4 animate-spin" /> : <Compass className="size-4" />}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Try the demo, no sign-up needed</span>
          <span className="block text-xs text-muted-foreground">{compact ? 'Look around four sample teams with a short tour.' : 'Look around four sample product teams with full access. A short tour shows you the main features, and you can skip it.'}</span>
        </span>
        <ArrowRight className="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
      </button>
      {state.error ? <p className="mt-1.5 text-xs text-destructive">{state.error}</p> : null}
    </form>
  )
}
