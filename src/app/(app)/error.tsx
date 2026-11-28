'use client'

import { Button } from '@/components/ui/button'

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const forbidden = error.message.includes('requires the') || error.message.includes('permission')
  return (
    <div className="flex flex-col items-center gap-3 py-20 text-center">
      <h2 className="text-lg font-semibold">{forbidden ? 'Not allowed' : 'Something went wrong'}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{forbidden ? error.message : 'An unexpected error occurred. It has been logged.'}</p>
      {error.digest ? <p className="font-mono text-xs text-muted-foreground">ref {error.digest}</p> : null}
      <Button variant="outline" onClick={reset}>
        Try again
      </Button>
    </div>
  )
}
