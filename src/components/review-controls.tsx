'use client'

import { useActionState, useEffect, useRef } from 'react'
import { CheckCircle2, ShieldCheck, Undo2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { celebrate } from '@/components/celebrate'
import { FormMessage, SubmitButton } from '@/components/form'
import { Input } from '@/components/ui/input'
import type { FormState } from '@/lib/actions'

/** Approve / reject controls for AI drafts. Publishing is always an explicit human action. */
export function ReviewControls({
  id,
  status,
  action,
  allowUnpublish,
}: {
  id: string
  status: string
  action: (s: FormState, fd: FormData) => Promise<FormState>
  allowUnpublish?: boolean
}) {
  const [state, formAction] = useActionState(action, {})
  const last = useRef(state)
  useEffect(() => {
    if (state === last.current) return
    last.current = state
    if (!state.ok) return
    if (/publish/i.test(state.message ?? '') && !/unpublish|back to draft/i.test(state.message ?? '')) {
      celebrate()
      toast.success(state.message ?? 'Published', { description: 'It is now searchable and citable in Ask why.' })
    } else toast(state.message ?? 'Updated')
  }, [state])
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      {status === 'draft' ? (
        <>
          <Input name="note" placeholder="Review note: what did you verify?" maxLength={2000} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton name="decision" value="publish" variant="success" pendingText="Publishing…" className="flex-1">
              <CheckCircle2 /> Approve &amp; publish
            </SubmitButton>
            <SubmitButton name="decision" value="reject" variant="outline" pendingText="Rejecting…">
              <XCircle /> Reject
            </SubmitButton>
          </div>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" />
            Publishing adds this to the searchable knowledge base and makes it citable in Ask why. Your name is recorded as the reviewer.
          </p>
        </>
      ) : allowUnpublish && status === 'published' ? (
        <SubmitButton name="decision" value="unpublish" variant="outline" size="sm" pendingText="Updating…">
          <Undo2 /> Unpublish (back to draft)
        </SubmitButton>
      ) : null}
      {state.error ? <FormMessage state={state} /> : null}
    </form>
  )
}
