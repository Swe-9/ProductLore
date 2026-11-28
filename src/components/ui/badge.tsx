import { type VariantProps, cva } from 'class-variance-authority'
import type * as React from 'react'
import { cn } from '@/lib/utils'

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap [&_svg]:size-3', {
  variants: {
    variant: {
      default: 'border-transparent bg-primary text-primary-foreground',
      secondary: 'border-transparent bg-secondary text-secondary-foreground',
      outline: 'bg-card text-foreground',
      success: 'border-success/20 bg-success/12 text-success',
      warning: 'border-warning/30 bg-warning/15 text-warning-foreground',
      destructive: 'border-destructive/20 bg-destructive/10 text-destructive',
      info: 'border-info/20 bg-info/10 text-info',
      muted: 'border-transparent bg-muted text-muted-foreground',
      brand: 'border-primary/20 bg-primary/10 text-primary',
    },
  },
  defaultVariants: { variant: 'default' },
})

export interface BadgeProps extends React.ComponentProps<'span'>, VariantProps<typeof badgeVariants> {
  dot?: boolean
}

export function Badge({ className, variant, dot, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot ? <span className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  )
}
