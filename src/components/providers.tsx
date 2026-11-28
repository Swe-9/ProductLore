'use client'

import { Toaster as Sonner } from 'sonner'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { useTheme } from '@/components/theme'

export function Providers({ children }: { children: React.ReactNode }) {
  const { resolved } = useTheme()
  return (
    <TooltipPrimitive.Provider delayDuration={250} skipDelayDuration={150}>
      {children}
      <Sonner
        theme={resolved}
        position="bottom-right"
        closeButton
        richColors
        toastOptions={{ classNames: { toast: 'font-sans !rounded-xl !shadow-lg', description: '!text-muted-foreground' } }}
      />
    </TooltipPrimitive.Provider>
  )
}
