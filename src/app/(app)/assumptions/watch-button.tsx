'use client'

import { useActionState, useEffect, useRef } from 'react'
import { Radar } from 'lucide-react'
import { useFormStatus } from 'react-dom'
import { toast } from 'sonner'
import { runWatchNowAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import type { FormState } from '@/lib/actions'

function Btn() {
  const { pending } = useFormStatus()
  return (
    <Button variant="outline" type="submit" disabled={pending}>
      <Radar className={pending ? 'animate-spin' : ''} /> {pending ? 'Scanning…' : 'Run watcher'}
    </Button>
  )
}

export function WatchNowButton() {
  const [state, action] = useActionState<FormState, FormData>(() => runWatchNowAction(), {})
  const last = useRef(state)
  useEffect(() => {
    if (state === last.current) return
    last.current = state
    if (state.error) toast.error(state.error)
    else if (state.message) toast.success('Watcher queued', { description: state.message })
  }, [state])
  return (
    <form action={action}>
      <Btn />
    </form>
  )
}
