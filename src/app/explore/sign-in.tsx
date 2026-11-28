'use client'

import { useActionState } from 'react'
import { Eye, Loader2, PencilLine, ShieldCheck } from 'lucide-react'
import { loginAction } from '@/app/actions/auth'
import type { FormState } from '@/lib/actions'
import { cn } from '@/lib/utils'

const ROLE: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; cls: string }> = {
  owner: { label: 'Open as owner', icon: ShieldCheck, cls: 'bg-brand text-white border-transparent' },
  editor: { label: 'As member', icon: PencilLine, cls: 'bg-card' },
  viewer: { label: 'Read-only', icon: Eye, cls: 'bg-card' },
}

/** "Open this workspace" buttons on the Explore page (demo accounts only). */
export function ExploreSignIn({ logins, password }: { logins: { name: string; email: string; role: string }[]; password: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(loginAction, {})
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap gap-2">
        {logins.map((l) => {
          const r = ROLE[l.role] ?? ROLE.viewer!
          return (
            <form key={l.email} action={action}>
              <input type="hidden" name="email" value={l.email} />
              <input type="hidden" name="password" value={password} />
              <input type="hidden" name="next" value="/dashboard" />
              <button type="submit" disabled={pending} title={`Sign in as ${l.name}`} className={cn('inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-sm font-medium shadow-xs transition hover:-translate-y-px hover:shadow-md disabled:opacity-60', r.cls)}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <r.icon className="size-4" />} {r.label}
              </button>
            </form>
          )
        })}
      </div>
      {state.error ? <p className="text-xs text-destructive">{state.error}</p> : null}
    </div>
  )
}
