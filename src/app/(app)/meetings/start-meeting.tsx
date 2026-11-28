'use client'

import { useActionState, useState } from 'react'
import { FileUp, Loader2, Mic } from 'lucide-react'
import { startMeetingAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import type { FormState } from '@/lib/actions'
import { cn } from '@/lib/utils'

export function StartMeeting({ areas }: { areas: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(startMeetingAction, {})
  const [mode, setMode] = useState<'live' | 'paste'>('live')
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/30 p-1 text-[13px]">
        {(
          [
            ['live', 'Capture live', Mic],
            ['paste', 'Paste / upload notes', FileUp],
          ] as const
        ).map(([v, l, I]) => (
          <button key={v} type="button" onClick={() => setMode(v)} className={cn('inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md py-1.5 transition', mode === v ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            <I className="size-3.5" /> {l}
          </button>
        ))}
      </div>
      <Field label="Title">
        <Input name="title" required minLength={2} maxLength={200} placeholder="Weekly pricing sync" />
      </Field>
      <Field label="Attendees" hint="Comma separated">
        <Input name="attendees" placeholder="Emily Carter, Jake Morgan" />
      </Field>
      <Field label="Product area">
        <Select name="areaId" defaultValue="">
          <option value="">None</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      {mode === 'paste' ? (
        <>
          <Field label="Transcript or notes">
            <Textarea name="transcript" rows={8} placeholder={'Emily: We decided to keep the annual plan because…\nJake: I\u2019ll send the pricing deck by Friday.'} />
          </Field>
          <Field label="Or upload a transcript" hint="Text, Word, PDF, or a .vtt / .srt saved as .txt">
            <Input name="file" type="file" accept=".txt,.md,.docx,.pdf,.vtt,.srt,text/*" className="py-1.5" />
          </Field>
        </>
      ) : (
        <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">You&apos;ll get a live room with a microphone button (transcribed by your browser, nothing is sent to a third party for transcription) and a notes box. End the meeting to extract decisions and action items.</p>
      )}
      {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
      <Button type="submit" variant="brand" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Mic />} {mode === 'live' ? 'Start live meeting' : 'Save & open'}
      </Button>
    </form>
  )
}
