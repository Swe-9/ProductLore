'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import { Check, CircleHelp, GitBranch, ListChecks, Loader2, Mic, MicOff, Quote, Sparkles, Square, Target } from 'lucide-react'
import { toast } from 'sonner'
import { acceptProposalAction, endMeetingAction, saveTranscriptAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MeetingRow } from '@/lib/services/meetings'
import { cn } from '@/lib/utils'

/* Minimal typing for the browser Speech Recognition API (Chrome / Edge / Safari). */
interface SpeechResult {
  isFinal: boolean
  0: { transcript: string }
}
interface SpeechEvent {
  resultIndex: number
  results: ArrayLike<SpeechResult>
}
interface Recognizer {
  continuous: boolean
  interimResults: boolean
  lang: string
  start(): void
  stop(): void
  onresult: ((e: SpeechEvent) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error: string }) => void) | null
}
type RecognizerCtor = new () => Recognizer
function recognizerCtor(): RecognizerCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Live meeting room: browser speech-to-text plus a notes box, auto-saved. */
export function LiveRoom({ id, initial, canEdit }: { id: string; initial: string; canEdit: boolean }) {
  const router = useRouter()
  const [text, setText] = useState(initial)
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [speaker, setSpeaker] = useState('')
  const [saved, setSaved] = useState<'saved' | 'saving' | 'error'>('saved')
  const [ending, startEnd] = useTransition()
  const rec = useRef<Recognizer | null>(null)
  const want = useRef(false)
  const textRef = useRef(text)
  const supported = useSyncExternalStore(
    () => () => undefined,
    () => Boolean(recognizerCtor()),
    () => false,
  )

  // Debounced autosave of the whole transcript.
  useEffect(() => {
    textRef.current = text
    if (text === initial) return
    const t = setTimeout(async () => {
      setSaved('saving')
      const r = await saveTranscriptAction(id, text)
      setSaved(r.error ? 'error' : 'saved')
    }, 1200)
    return () => clearTimeout(t)
  }, [text, id, initial])

  const toggle = () => {
    const Ctor = recognizerCtor()
    if (!Ctor) return
    if (listening) {
      want.current = false
      rec.current?.stop()
      setListening(false)
      return
    }
    const r = new Ctor()
    r.continuous = true
    r.interimResults = true
    r.lang = navigator.language || 'en-US'
    r.onresult = (e) => {
      let finalText = ''
      let live = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!
        if (res.isFinal) finalText += res[0].transcript
        else live += res[0].transcript
      }
      setInterim(live)
      if (finalText.trim()) {
        const line = `${speaker.trim() ? `${speaker.trim()}: ` : ''}${finalText.trim()}`
        setText((t) => (t ? `${t}\n${line}` : line))
      }
    }
    r.onerror = (e) => {
      if (e.error === 'not-allowed') {
        toast.error('Microphone access was blocked. Allow it in the browser, or type notes instead.')
        want.current = false
        setListening(false)
      }
    }
    // Browsers stop recognition after a pause: restart while the user wants it on.
    r.onend = () => {
      if (want.current) r.start()
      else setListening(false)
    }
    rec.current = r
    want.current = true
    r.start()
    setListening(true)
  }

  useEffect(
    () => () => {
      want.current = false
      rec.current?.stop()
    },
    [],
  )

  const end = () =>
    startEnd(async () => {
      want.current = false
      rec.current?.stop()
      await saveTranscriptAction(id, textRef.current)
      const r = await endMeetingAction(id)
      if (r.error) toast.error(r.error)
      else {
        toast.success('Meeting ended. Review the proposals below.')
        router.refresh()
      }
    })

  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3 border-b pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="relative flex size-2.5">
              {listening ? <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-70" /> : null}
              <span className={cn('relative inline-flex size-2.5 rounded-full', listening ? 'bg-destructive' : 'bg-muted-foreground/40')} />
            </span>
            Transcript
          </CardTitle>
          <span className="text-xs text-muted-foreground">
            {words} words · {saved === 'saving' ? 'saving…' : saved === 'error' ? 'not saved' : 'saved'}
          </span>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 pt-4">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            readOnly={!canEdit}
            rows={18}
            placeholder={'Type notes as the meeting goes, or turn on the microphone.\n\nTip: start lines with a name, e.g. "Emily: we decided to…"'}
            className="w-full resize-y rounded-lg border bg-background p-3 font-mono text-[13px] leading-relaxed outline-none focus:border-primary/60"
          />
          {interim ? <p className="rounded-md bg-muted/50 px-3 py-2 text-[13px] italic text-muted-foreground">{interim}…</p> : null}
        </CardContent>
      </Card>
      <div className="flex flex-col gap-4">
        <Card>
          <CardContent className="flex flex-col gap-3 p-4">
            <Button onClick={toggle} disabled={!supported || !canEdit} variant={listening ? 'destructive' : 'brand'} size="lg">
              {listening ? <MicOff /> : <Mic />} {listening ? 'Stop microphone' : 'Start microphone'}
            </Button>
            {!supported ? <p className="text-xs text-muted-foreground">Live transcription isn&apos;t available in this browser. Type or paste notes instead.</p> : <p className="text-xs text-muted-foreground">Transcribed by your browser. Speak clearly; it works best with one speaker at a time.</p>}
            <label className="flex flex-col gap-1 text-xs font-medium">
              Current speaker (optional)
              <input value={speaker} onChange={(e) => setSpeaker(e.target.value)} placeholder="e.g. Emily" className="h-9 rounded-lg border bg-card px-3 text-sm font-normal" />
            </label>
          </CardContent>
        </Card>
        {canEdit ? (
          <Card>
            <CardContent className="flex flex-col gap-2 p-4">
              <p className="text-sm font-medium">Done?</p>
              <p className="text-xs text-muted-foreground">Ending saves the transcript as a searchable source and drafts the decisions, assumptions and action items that were said. Nothing is created until you accept it.</p>
              <Button onClick={end} disabled={ending || words < 5} variant="outline">
                {ending ? <Loader2 className="animate-spin" /> : <Square />} End meeting &amp; extract
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  )
}

/** Proposals extracted from an ended meeting, each with its exact quote and an Accept button. */
export function Proposals({ meeting, canEdit }: { meeting: MeetingRow; canEdit: boolean }) {
  const ex = meeting.extracted
  const [accepted, setAccepted] = useState<Record<string, string>>(('accepted' in ex ? ex.accepted : undefined) ?? {})
  const [busy, setBusy] = useState<string | null>(null)
  if (!('decisions' in ex)) return <p className="text-sm text-muted-foreground">Nothing was extracted.</p>
  const accept = async (kind: 'decision' | 'assumption' | 'action', i: number) => {
    const key = `${kind}:${i}`
    setBusy(key)
    const r = await acceptProposalAction(meeting.id, kind, i)
    setBusy(null)
    if (r.error) toast.error(r.error)
    else {
      setAccepted((a) => ({ ...a, [key]: r.href! }))
      toast.success(kind === 'action' ? 'Task created' : kind === 'decision' ? 'Decision logged' : 'Assumption added')
    }
  }
  const Item = ({ k, i, title, sub, quote }: { k: 'decision' | 'assumption' | 'action'; i: number; title: string; sub?: string; quote: string }) => {
    const key = `${k}:${i}`
    const done = accepted[key]
    return (
      <li className={cn('rounded-xl border p-3', done && 'border-success/40 bg-success/[0.04]')}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-medium leading-snug">{title}</p>
            {sub ? <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p> : null}
            <p className="mt-1.5 flex gap-1.5 text-xs text-muted-foreground">
              <Quote className="mt-0.5 size-3 shrink-0 text-primary/70" /> “{quote}”
            </p>
          </div>
          {done ? (
            <Link href={done} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-success">
              <Check className="size-3.5" /> Added
            </Link>
          ) : canEdit ? (
            <Button size="sm" variant="outline" onClick={() => accept(k, i)} disabled={busy === key}>
              {busy === key ? <Loader2 className="animate-spin" /> : null} Accept
            </Button>
          ) : null}
        </div>
      </li>
    )
  }
  const col = (title: string, Icon: React.ComponentType<{ className?: string }>, children: React.ReactNode, n: number) => (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Icon className="size-4 text-primary" /> {title} <span className="rounded bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{n}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>{n ? <ul className="flex flex-col gap-2">{children}</ul> : <p className="text-sm text-muted-foreground">None detected.</p>}</CardContent>
    </Card>
  )
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent className="flex gap-3 p-4">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand">
            <Sparkles className="size-4 text-white" />
          </span>
          <div className="min-w-0">
            <p className="text-sm">{ex.summary}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Proposals by {ex.provider?.split(':')[0] ?? 'Productlore'} · each one quotes the transcript · nothing is saved until you accept it
              {meeting.document_id ? (
                <>
                  {' · '}
                  <Link href={`/sources/${meeting.document_id}`} className="text-primary hover:underline">
                    full transcript
                  </Link>
                </>
              ) : null}
            </p>
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-5 xl:grid-cols-3">
        {col('Decisions', GitBranch, ex.decisions.map((d, i) => <Item key={i} k="decision" i={i} title={d.title} sub={d.rationale ? `Why: ${d.rationale}` : undefined} quote={d.quote} />), ex.decisions.length)}
        {col('Action items', ListChecks, ex.actionItems.map((a, i) => <Item key={i} k="action" i={i} title={a.title} sub={[a.owner && `Owner: ${a.owner}`, a.due && `Due: ${a.due}`].filter(Boolean).join(' · ') || undefined} quote={a.quote} />), ex.actionItems.length)}
        {col('Assumptions', Target, ex.assumptions.map((a, i) => <Item key={i} k="assumption" i={i} title={a.statement} quote={a.quote} />), ex.assumptions.length)}
      </div>
      {ex.openQuestions.length ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <CircleHelp className="size-4 text-primary" /> Open questions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc pl-5 text-sm">
              {ex.openQuestions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">Transcript</summary>
        <pre className="mt-3 whitespace-pre-wrap font-mono text-xs leading-relaxed text-muted-foreground">{meeting.transcript}</pre>
      </details>
    </div>
  )
}
