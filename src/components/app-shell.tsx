'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Check, ChevronsUpDown, Compass, Keyboard, LogOut, Menu, Moon, Plus, Settings, Sun, Trash2, UserRound } from 'lucide-react'
import { logoutAction, switchWorkspaceTo } from '@/app/actions/auth'
import { NewWorkspaceDialog } from '@/components/new-workspace'
import { SearchTrigger } from '@/components/quick-log'
import { Logo, Sidebar, navItemFor } from '@/components/sidebar'
import { useTheme } from '@/components/theme'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, SheetContent } from '@/components/ui/dialog'
import {
  Avatar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@/components/ui/overlay'
import { Badge } from '@/components/ui/badge'
import { QuickLogButton } from '@/components/quick-log'
import type { WorkspaceTemplate } from '@/lib/seed/templates'
import { cn } from '@/lib/utils'

export interface ShellProps {
  user: { name: string; email: string; avatarUrl: string | null }
  role: string
  workspace: { name: string; slug: string }
  memberships: { id: string; name: string; slug: string; role: string }[]
  counts: { flags: number; drafts: number; unread: number; nosources: number }
  /** Set when no background worker is running (admins only). */
  workerDown?: { queued: number; lastBeatAt: string | null } | null
  templates: WorkspaceTemplate[]
}

function WorkspaceSwitcher({ workspace, memberships, role, templates }: Pick<ShellProps, 'workspace' | 'memberships' | 'role' | 'templates'>) {
  const [pending, start] = useTransition()
  const [creating, setCreating] = useState(false)
  const router = useRouter()
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-tour="workspace-switcher"
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border bg-card p-2 text-left shadow-xs transition hover:border-primary/30 data-[state=open]:border-primary/40"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-xs font-bold text-white">{workspace.name.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold">{workspace.name}</span>
            <span className="block text-[11px] capitalize text-muted-foreground">{pending ? 'Switching…' : role}</span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[70vh] w-[var(--radix-dropdown-menu-trigger-width)] min-w-64 overflow-y-auto">
        <DropdownMenuLabel>Workspaces ({memberships.length})</DropdownMenuLabel>
        {memberships.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => (m.slug === workspace.slug ? router.push('/dashboard') : start(() => switchWorkspaceTo(m.slug)))}>
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-[11px] font-semibold">{m.name.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{m.name}</span>
              <span className="block text-[11px] capitalize text-muted-foreground">{m.role}</span>
            </span>
            {m.slug === workspace.slug ? <Check className="!text-primary" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings#general">
            <Settings /> Workspace settings
          </Link>
        </DropdownMenuItem>
        {role === 'owner' ? (
          <DropdownMenuItem asChild className="text-destructive data-[highlighted]:text-destructive [&_svg]:!text-destructive">
            <Link href="/settings#danger">
              <Trash2 /> Delete workspace
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setCreating(true)} className="text-primary data-[highlighted]:text-primary [&_svg]:!text-primary">
          <span className="grid size-6 shrink-0 place-items-center rounded-md border border-dashed border-primary/50">
            <Plus className="size-3.5" />
          </span>
          Create workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <NewWorkspaceDialog open={creating} onOpenChange={setCreating} templates={templates} />
    </>
  )
}

function UserMenu({ user, role }: Pick<ShellProps, 'user' | 'role'>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-tour="account" className="cursor-pointer rounded-full transition hover:ring-4 hover:ring-primary/15 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/30" aria-label="Account menu">
          <Avatar name={user.name} src={user.avatarUrl} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <div className="flex items-center gap-3 px-2 py-2">
          <Avatar name={user.name} src={user.avatarUrl} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">{user.email}</p>
            <Badge variant="brand" className="mt-1 capitalize">
              {role}
            </Badge>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings#account">
            <UserRound /> Your account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => window.dispatchEvent(new Event('productlore:tour'))}>
          <Compass /> Take the product tour
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }))}>
          <Keyboard /> Keyboard shortcuts
          <kbd className="ml-auto font-mono text-[10px] text-muted-foreground">?</kbd>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void logoutAction()} className="text-destructive data-[highlighted]:text-destructive [&_svg]:!text-destructive">
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ThemeToggle() {
  const { resolved, setTheme } = useTheme()
  return (
    <Tooltip content={resolved === 'dark' ? 'Light mode' : 'Dark mode'}>
      <Button variant="ghost" size="icon-sm" aria-label="Toggle theme" onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}>
        {resolved === 'dark' ? <Sun /> : <Moon />}
      </Button>
    </Tooltip>
  )
}

function useCrumb() {
  const path = usePathname()
  const item = navItemFor(path)
  return { item, deeper: item ? path !== item.href : false }
}

export function AppShell({ children, ...p }: ShellProps & { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const { item, deeper } = useCrumb()
  const sidebarCounts = { flags: p.counts.flags, drafts: p.counts.drafts, nosources: p.counts.nosources, unread: p.counts.unread }

  const sidebarBody = (onNavigate?: () => void) => (
    <>
      <Link href="/dashboard" className="mb-5 flex items-center px-1.5" onClick={onNavigate}>
        <Logo />
      </Link>
      <div className="mb-5">
        <WorkspaceSwitcher workspace={p.workspace} memberships={p.memberships} role={p.role} templates={p.templates} />
      </div>
      <div className="-mr-1 flex-1 overflow-y-auto pr-1">
        <Sidebar counts={sidebarCounts} onNavigate={onNavigate} />
      </div>
    </>
  )

  return (
    <div className="bg-paper flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-md">
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r bg-sidebar/85 px-3 py-4 backdrop-blur md:flex">{sidebarBody()}</aside>
      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent>
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          {sidebarBody(() => setMobileOpen(false))}
        </SheetContent>
      </Dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/75 px-3 backdrop-blur-xl sm:gap-3 md:px-6">
          <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>
            <Menu />
          </Button>
          <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1 text-sm md:flex">
            <Tooltip content="Go to workspace overview">
              <Link href="/dashboard" className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground">
                <span className="grid size-4 shrink-0 place-items-center rounded bg-brand text-[9px] font-bold text-white">{p.workspace.name.slice(0, 1).toUpperCase()}</span>
                <span className="truncate">{p.workspace.name}</span>
              </Link>
            </Tooltip>
            {item ? (
              <>
                <span className="text-muted-foreground" aria-hidden>/</span>
                <Link
                  href={item.href}
                  aria-current={deeper ? undefined : 'page'}
                  className={cn(`tone-${item.tone ?? 'slate'} inline-flex items-center gap-1.5 truncate rounded-md px-1.5 py-0.5 transition hover:bg-accent`, deeper ? 'text-muted-foreground hover:text-foreground' : 'font-semibold')}
                >
                  <span className="tone-bar size-2 rounded-full" aria-hidden />
                  {item.label}
                </Link>
              </>
            ) : null}
            {p.role === 'viewer' ? (
              <Badge variant="muted" className="ml-1">
                read-only
              </Badge>
            ) : null}
          </nav>
          <div className="flex min-w-0 flex-1 justify-end sm:px-2">
            <SearchTrigger />
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <QuickLogButton />
            <ThemeToggle />
            <UserMenu user={p.user} role={p.role} />
          </div>
        </header>
        {p.workerDown ? (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/40 bg-warning/10 px-4 py-2 text-[13px] md:px-6 lg:px-8">
            <span className="font-semibold text-warning-foreground">Background worker is not running.</span>
            <span className="text-foreground/80">
              Uploads are not being indexed and AI drafts, meeting extraction and the assumption watcher are paused
              {p.workerDown.queued ? ` (${p.workerDown.queued} job${p.workerDown.queued === 1 ? '' : 's'} waiting)` : ''}. Start it with <code className="rounded bg-muted px-1 font-mono text-xs">npm run worker</code>, or run the{' '}
              <code className="rounded bg-muted px-1 font-mono text-xs">worker</code> service next to the web app.
            </span>
          </div>
        ) : null}
        <main id="main" className={cn(`tone-${item?.tone ?? 'coral'}`, 'w-full max-w-[1680px] flex-1 px-4 py-6 md:px-6 lg:px-8 2xl:px-10')}>
          {children}
        </main>
      </div>
    </div>
  )
}
