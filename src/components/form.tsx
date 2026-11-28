'use client'

import { useActionState, useEffect, useRef } from 'react'
import { useFormStatus } from 'react-dom'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { celebrate } from '@/components/celebrate'
import { Button, type ButtonProps } from '@/components/ui/button'
import { Alert } from '@/components/ui/misc'
import type { FormState } from '@/lib/actions'

export function SubmitButton({ children, pendingText, ...props }: ButtonProps & { pendingText?: string }) {
  const { pending, data } = useFormStatus()
  // When several submit buttons share a form, only the one that was clicked shows progress.
  const mine = !props.name || !data || data.get(props.name) === props.value
  return (
    <Button type="submit" disabled={pending || props.disabled} aria-busy={pending && mine} {...props}>
      {pending && mine ? (
        <>
          <Loader2 className="animate-spin" />
          {pendingText ?? 'Saving…'}
        </>
      ) : (
        children
      )}
    </Button>
  )
}

export function FormMessage({ state }: { state: FormState }) {
  if (state.error) return <Alert variant="destructive">{state.error}</Alert>
  if (state.message) return <Alert variant="success">{state.message}</Alert>
  return null
}

/**
 * Generic client form bound to a server action that returns FormState.
 * Feedback: errors stay inline (next to the fields); successes raise a toast.
 * Long success messages (e.g. one-time invite links) stay inline as well.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  successToast,
  celebrateOnSuccess,
}: {
  action: (state: FormState, fd: FormData) => Promise<FormState>
  children: React.ReactNode
  className?: string
  resetOnSuccess?: boolean
  /** Override the toast title; set false to keep success inline. */
  successToast?: string | false
  celebrateOnSuccess?: boolean
}) {
  const [state, formAction] = useActionState(action, {})
  const ref = useRef<HTMLFormElement>(null)
  const last = useRef(state)
  const inline = successToast === false || (state.message?.length ?? 0) > 140 || /https?:\/\//.test(state.message ?? '')
  useEffect(() => {
    if (state === last.current) return
    last.current = state
    if (resetOnSuccess && state.ok) ref.current?.reset()
    if (state.ok && !inline) {
      toast.success(successToast || state.message || 'Saved')
      if (celebrateOnSuccess) celebrate()
    }
  }, [state, resetOnSuccess, inline, successToast, celebrateOnSuccess])
  return (
    <form ref={ref} action={formAction} className={className}>
      {children}
      <div className="mt-3 empty:hidden">{state.error || inline ? <FormMessage state={state} /> : null}</div>
    </form>
  )
}
