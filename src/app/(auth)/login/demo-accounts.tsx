'use client'

import { useRef } from 'react'
import { ArrowRight, Eye, PencilLine, Rocket, ShieldCheck } from 'lucide-react'
import { Avatar } from '@/components/ui/overlay'
import { cn } from '@/lib/utils'

export interface DemoWorkspaceLogins {
  key: string
  name: string
  blurb: string
  accounts: { email: string; name: string; role: 'owner' | 'admin' | 'editor' | 'viewer' }[]
}

const ROLE: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; cls: string }> = {
  owner: { label: 'Owner', icon: ShieldCheck, cls: 'bg-primary/10 text-primary' },
  editor: { label: 'Member', icon: PencilLine, cls: 'bg-info/10 text-info' },
  viewer: { label: 'Read-only', icon: Eye, cls: 'bg-muted text-muted-foreground' },
}

/**
 * One-click demo sign-in (dev / demo deployments only). A single simple list:
 * each demo workspace shows its owner, member and read-only accounts.
 */
export function DemoAccounts({ workspaces, onboarding, password }: { workspaces: DemoWorkspaceLogins[]; onboarding: { email: string; name: string }; password: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const signIn = (email: string) => {
    const form = ref.current?.closest('div[data-login]')?.querySelector('form')
    if (!form) return
    ;(form.elements.namedItem('email') as HTMLInputElement).value = email
    ;(form.elements.namedItem('password') as HTMLInputElement).value = password
    form.requestSubmit()
  }
  return (
    <div ref={ref} className="mt-7">
      <div className="mb-2 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Or see it as one of the team</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <p className="mb-2 text-center text-[11.5px] text-muted-foreground">Sign in as a sample person to see what an owner, a member or a read-only viewer can do.</p>
      <div className="flex max-h-[340px] flex-col overflow-y-auto rounded-xl border bg-card shadow-xs">
        {workspaces.map((w, wi) => (
          <div key={w.key} className={cn('px-1.5 pb-1.5 pt-2', wi > 0 && 'border-t')}>
            <p className="px-2 text-[11.5px] font-semibold">{w.name}</p>
            <p className="mb-1 px-2 text-[11px] text-muted-foreground">{w.blurb}</p>
            {w.accounts.map((a) => {
              const r = ROLE[a.role] ?? ROLE.viewer!
              return (
                <button
                  key={a.email}
                  type="button"
                  onClick={() => signIn(a.email)}
                  className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-accent/60"
                >
                  <Avatar name={a.name} size="xs" />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{a.name}</span>
                  <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-px text-[10px] font-medium', r.cls)}>
                    <r.icon className="size-3" /> {r.label}
                  </span>
                  <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
                </button>
              )
            })}
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => signIn(onboarding.email)}
        className="group mt-2 flex w-full cursor-pointer items-center gap-3 rounded-xl border border-dashed bg-card px-3 py-2.5 text-left transition hover:border-primary/40"
      >
        <span className="grid size-7 place-items-center rounded-full bg-success/12 text-success">
          <Rocket className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">Start with an empty workspace</span>
          <span className="block text-[11px] text-muted-foreground">See what a brand-new team sees, with setup steps and templates</span>
        </span>
        <ArrowRight className="size-4 text-muted-foreground opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
      </button>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        Password for every sample person: <span className="font-mono">{password}</span>
      </p>
    </div>
  )
}
