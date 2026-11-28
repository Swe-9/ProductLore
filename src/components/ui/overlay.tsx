'use client'

import { createContext, useContext, useMemo, useState } from 'react'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import type * as React from 'react'
import { cn } from '@/lib/utils'

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------

export function Tooltip({ content, children, side = 'top', className }: { content: React.ReactNode; children: React.ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; className?: string }) {
  if (!content) return <>{children}</>
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn(
            'z-[60] max-w-xs rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md data-[state=delayed-open]:animate-fade-in',
            className,
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

// ---------------------------------------------------------------------------
// Dropdown menu
// ---------------------------------------------------------------------------

export const DropdownMenu = DropdownPrimitive.Root
export const DropdownMenuTrigger = DropdownPrimitive.Trigger
export const DropdownMenuGroup = DropdownPrimitive.Group
export const DropdownMenuRadioGroup = DropdownPrimitive.RadioGroup

export function DropdownMenuContent({ className, sideOffset = 6, ...props }: React.ComponentProps<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        sideOffset={sideOffset}
        className={cn('z-50 min-w-48 overflow-hidden rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg data-[state=open]:animate-fade-in', className)}
        {...props}
      />
    </DropdownPrimitive.Portal>
  )
}

const itemCls =
  'relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none transition-colors data-[disabled]:pointer-events-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-muted-foreground'

export function DropdownMenuItem({ className, ...props }: React.ComponentProps<typeof DropdownPrimitive.Item>) {
  return <DropdownPrimitive.Item className={cn(itemCls, className)} {...props} />
}

export function DropdownMenuRadioItem({ className, children, ...props }: React.ComponentProps<typeof DropdownPrimitive.RadioItem>) {
  return (
    <DropdownPrimitive.RadioItem className={cn(itemCls, 'pr-8', className)} {...props}>
      {children}
      <DropdownPrimitive.ItemIndicator className="absolute right-2 size-1.5 rounded-full bg-primary" />
    </DropdownPrimitive.RadioItem>
  )
}

export function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof DropdownPrimitive.Label>) {
  return <DropdownPrimitive.Label className={cn('px-2 py-1.5 text-xs font-medium text-muted-foreground', className)} {...props} />
}

export function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DropdownPrimitive.Separator>) {
  return <DropdownPrimitive.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />
}

// ---------------------------------------------------------------------------
// Avatar (initials, deterministic colour)
// ---------------------------------------------------------------------------

const AVATAR_HUES = [278, 320, 200, 158, 30, 250, 345, 180]

/**
 * Profile pictures of the people in the current workspace, provided once by
 * the app layout so any <Avatar name=…> can show a photo without each query
 * having to select it. Lookup is by user id when given, else by unique name.
 */
const PeopleContext = createContext<{ byId: Map<string, string>; byName: Map<string, string> } | null>(null)

export function PeopleProvider({ people, children }: { people: { id: string; name: string; avatarUrl: string | null }[]; children: React.ReactNode }) {
  const value = useMemo(() => {
    const byId = new Map<string, string>()
    const byName = new Map<string, string>()
    const dup = new Set<string>()
    for (const p of people) {
      if (!p.avatarUrl) continue
      byId.set(p.id, p.avatarUrl)
      if (byName.has(p.name)) dup.add(p.name)
      byName.set(p.name, p.avatarUrl)
    }
    for (const n of dup) byName.delete(n)
    return { byId, byName }
  }, [people])
  return <PeopleContext.Provider value={value}>{children}</PeopleContext.Provider>
}

/**
 * Person avatar: the profile picture when the user has one (`src`, from
 * `avatarUrl()`), otherwise colored initials. Falls back to initials if the
 * image fails to load.
 */
export function Avatar({ name, src: explicit, userId, size = 'md', className }: { name: string | null | undefined; src?: string | null; userId?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  const people = useContext(PeopleContext)
  const n = (name ?? '?').trim()
  const src = explicit !== undefined ? explicit : ((userId ? people?.byId.get(userId) : undefined) ?? people?.byName.get(n) ?? null)
  const initials = n
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?'
  let h = 0
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const hue = AVATAR_HUES[h % AVATAR_HUES.length] ?? 278
  const dims = { xs: 'size-5 text-[9px]', sm: 'size-6 text-[10px]', md: 'size-8 text-xs', lg: 'size-10 text-sm', xl: 'size-20 text-2xl' }[size]
  if (src && broken !== src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- same-origin, already sized, private cache
      <img src={src} alt={n} title={n} width={80} height={80} loading="lazy" decoding="async" onError={() => setBroken(src)} className={cn('inline-block shrink-0 select-none rounded-full bg-muted object-cover ring-2 ring-card', dims, className)} />
    )
  }
  return (
    <span
      title={n}
      aria-label={n}
      className={cn('inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white ring-2 ring-card', dims, className)}
      style={{ background: `linear-gradient(135deg, oklch(0.62 0.17 ${hue}), oklch(0.5 0.19 ${hue + 25}))` }}
    >
      {initials}
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton h-4', className)} />
}
