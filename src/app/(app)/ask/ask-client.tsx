'use client'

import Link from 'next/link'
import { useActionState, useEffect, useRef, useState, useTransition } from 'react'
import { ArrowUp, Check, CircleHelp, Copy, Database, History, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Telescope } from 'lucide-react'
import { toast } from 'sonner'
import { type AskState, askAction, openAnswerAction } from '@/app/actions/workspace'
import { ClaimList, ConfidenceBadge, SOURCE_LABEL, SourceIcon } from '@/components/claims'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Kbd } from '@/components/ui/dialog'
import { Select } from '@/components/ui/input'
import { Alert } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/overlay'
import type { AnswerResult, QuestionHistoryItem } from '@/lib/services/qa'
import { cn, formatRelative } from '@/lib/utils'

/** Client-side identity used only to suppress accidental double submits. */
const norm = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const STAGES = [
  { label: 'Searching your sources', icon: Database },
  { label: 'Screening for prompt injection', icon: ShieldCheck },
  { label: 'Drafting a grounded answer', icon: Sparkles },
  { label: 'Verifying every citation', icon: Check },
]

function Thinking() {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setStage((s) => Math.min(STAGES.length - 1, s + 1)), 650)
    return () => clearInterval(t)
  }, [])
  return (
    <Card className="overflow-hidden animate-fade-up">
      <div className="h-0.5 w-full overflow-hidden bg-muted">
        <div className="bg-brand h-full w-1/3 animate-[shimmer_1.2s_linear_infinite] bg-[length:200%_100%]" style={{ width: `${((stage + 1) / STAGES.length) * 100}%`, transition: 'width .6s ease' }} />
      </div>
      <CardContent className="flex flex-col gap-2.5 p-5">
        {STAGES.map((s, i) => (
          <div key={s.label} className={cn('flex items-center gap-2.5 text-sm transition-opacity', i > stage ? 'opacity-35' : 'opacity-100')}>
            <span className={cn('grid size-6 place-items-center rounded-full', i < stage ? 'bg-success/15 text-success' : i === stage ? 'bg-primary/12 text-primary' : 'bg-muted text-muted-foreground')}>
              {i < stage ? <Check className="size-3.5" /> : <s.icon className={cn('size-3.5', i === stage && 'animate-pulse')} />}
            </span>
            {s.label}
            {i === stage ? <span className="ml-1 inline-flex gap-0.5">{[0, 1, 2].map((d) => <span key={d} className="size-1 animate-bounce rounded-full bg-primary" style={{ animationDelay: `${d * 120}ms` }} />)}</span> : null}
          </div>
        ))}
        <div className="mt-2 flex flex-col gap-2">
          <div className="skeleton h-3.5 w-11/12" />
          <div className="skeleton h-3.5 w-9/12" />
          <div className="skeleton h-14 w-full" />
        </div>
      </CardContent>
    </Card>
  )
}

function answerAsText(question: string, r: AnswerResult): string {
  const lines = [`Q: ${question}`, '']
  let n = 1
  for (const c of r.claims) {
    const refs = c.citations.map(() => `[${n++}]`).join('')
    lines.push(`- ${c.text} ${refs} (${c.confidence.label} confidence)`)
  }
  lines.push('', 'Sources:')
  n = 1
  for (const c of r.claims) for (const ci of c.citations) lines.push(`[${n++}] ${SOURCE_LABEL[ci.sourceType ?? ci.kind] ?? ci.kind}: ${ci.title}${ci.url ? ` (${ci.url})` : ''}\n    "${ci.quote}"`)
  return lines.join('\n')
}

export function AskClient({
  areas,
  initialQuestion,
  provider,
  examples,
  history,
  autoFocus,
  autoRun,
  emptyWorkspace,
  canEdit,
}: {
  areas: { id: string; name: string }[]
  initialQuestion: string
  provider: string
  examples: string[]
  history: QuestionHistoryItem[]
  autoFocus: boolean
  autoRun?: boolean
  emptyWorkspace: boolean
  canEdit: boolean
}) {
  const [asked, ask] = useActionState<AskState, FormData>(askAction, {})
  const [opened, open] = useActionState<AskState, FormData>(openAnswerAction, {})
  const [pending, startTransition] = useTransition()
  const [question, setQuestion] = useState(initialQuestion)
  const [areaId, setAreaId] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const inFlight = useRef<string | null>(null)
  const autoRan = useRef(false)
  const textRef = useRef<HTMLTextAreaElement>(null)

  // Whichever came back last (a fresh ask or a re-opened history item) is shown.
  const state = (opened.nonce ?? 0) > (asked.nonce ?? 0) ? opened : asked
  const r = state.result
  const shownKey = state.question ? `${norm(state.question)}|${areaId}` : null

  useEffect(() => {
    if (autoFocus) textRef.current?.focus()
  }, [autoFocus])
  useEffect(() => {
    if (!pending) inFlight.current = null
  }, [pending])
  // Auto-grow the composer.
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(200, el.scrollHeight)}px`
  }, [question])

  const submit = (q: string, opts: { refresh?: boolean } = {}) => {
    const text = q.trim().replace(/\s+/g, ' ')
    if (text.length < 3) return
    const key = `${norm(text)}|${areaId}`
    if (pending || inFlight.current) {
      setNotice('Still answering the previous question…')
      return
    }
    if (!opts.refresh && key === shownKey && r) {
      setNotice('That question is already answered below. Use “Re-run” to check again.')
      return
    }
    setNotice(null)
    setQuestion(text)
    inFlight.current = key
    const fd = new FormData()
    fd.set('question', text)
    fd.set('areaId', areaId)
    if (opts.refresh) fd.set('refresh', '1')
    startTransition(() => ask(fd))
  }

  useEffect(() => {
    if (autoRun && initialQuestion && !autoRan.current) {
      autoRan.current = true
      submit(initialQuestion)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, initialQuestion])

  const reopen = (h: QuestionHistoryItem) => {
    if (pending) return
    setNotice(null)
    setQuestion(h.question)
    const fd = new FormData()
    fd.set('id', h.lastId)
    startTransition(() => open(fd))
  }

  const copy = async () => {
    if (!r || !state.question) return
    await navigator.clipboard.writeText(answerAsText(state.question, r))
    setCopied(true)
    toast.success('Answer copied with sources')
    setTimeout(() => setCopied(false), 1500)
  }

  const sourceKinds = r ? [...new Set(r.claims.flatMap((c) => c.citations.map((ci) => ci.sourceType ?? ci.kind)))] : []

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px] 2xl:grid-cols-[1fr_360px]">
      <div className="flex min-w-0 flex-col gap-5">
        {emptyWorkspace ? (
          <Alert variant="info">
            This workspace has no sources or decisions yet, so every answer will be &ldquo;not enough evidence&rdquo;.{' '}
            {canEdit ? (
              <>
                <Link href="/sources/connect" className="font-medium text-primary hover:underline">
                  Connect Slack or Google Drive
                </Link>{' '}
                or{' '}
                <Link href="/dashboard#get-started" className="font-medium text-primary hover:underline">
                  load a sample project
                </Link>
                .
              </>
            ) : (
              'Ask an editor to connect a source.'
            )}
          </Alert>
        ) : null}

        {/* Composer */}
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            submit(question)
          }}
        >
          <div className="rounded-2xl border bg-card shadow-md transition focus-within:border-primary/50 focus-within:ring-4 focus-within:ring-ring/15">
            <textarea
              ref={textRef}
              name="question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Why did we…?"
              className="block max-h-[200px] min-h-[60px] w-full resize-none bg-transparent px-4 pt-4 text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground"
              maxLength={1000}
              rows={2}
              required
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submit(question)
                }
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3">
              <div className="flex items-center gap-2">
                <Select value={areaId} onChange={(e) => setAreaId(e.target.value)} className="h-8 w-48 rounded-lg text-xs" aria-label="Product area">
                  <option value="">All product areas</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
                <Tooltip content="The model answering this workspace. Falls back to the offline model automatically.">
                  <span className="hidden cursor-help items-center gap-1 rounded-full bg-muted px-2 py-1 text-[11px] text-muted-foreground sm:inline-flex">
                    <Sparkles className="size-3" /> {provider.split(':')[0]}
                  </span>
                </Tooltip>
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden text-[11px] text-muted-foreground sm:inline">
                  <Kbd>↵</Kbd> to ask · <Kbd>⇧↵</Kbd> new line
                </span>
                <Button type="submit" size="icon" variant="brand" disabled={pending || question.trim().length < 3} aria-label="Ask" className="rounded-xl">
                  {pending ? <RefreshCw className="animate-spin" /> : <ArrowUp />}
                </Button>
              </div>
            </div>
          </div>
          {examples.length && !r && !pending ? (
            <div className="flex flex-wrap gap-2">
              <span className="py-1 text-xs text-muted-foreground">Try:</span>
              {examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={pending}
                  className="cursor-pointer rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground shadow-xs transition hover:-translate-y-px hover:border-primary/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => submit(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          ) : null}
          {notice ? <p className="text-sm text-muted-foreground animate-fade-in">{notice}</p> : null}
        </form>

        {state.error ? <Alert variant="destructive">{state.error}</Alert> : null}

        {pending ? <Thinking /> : null}

        {!pending && !r && !state.error ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center animate-fade-up">
            <div className="grid size-12 place-items-center rounded-2xl bg-primary/10">
              <Telescope className="size-6 text-primary" />
            </div>
            <p className="font-semibold">Ask why the team did something</p>
            <p className="max-w-md text-sm text-muted-foreground">Productlore answers only from your ingested Slack, Drive and Jira content and decision log. Every claim links to a verbatim quote, and it says so when the evidence isn&apos;t there.</p>
          </div>
        ) : null}

        {r && !pending ? (
          <div className="flex flex-col gap-4 animate-fade-up">
            {state.question ? <p className="text-sm text-muted-foreground">“{state.question}”</p> : null}
            {r.reused ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 px-4 py-2.5 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <History className="size-4 shrink-0" />
                  <span>
                    Asked {r.reused.times > 1 ? `${r.reused.times}× · ` : ''}last answered {formatRelative(r.reused.askedAt)}
                    {r.reused.askedBy ? ` for ${r.reused.askedBy}` : ''}. Nothing new ingested since, so here&apos;s that verified answer.
                  </span>
                </span>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => submit(state.question ?? question, { refresh: true })}>
                  <RefreshCw /> Re-run
                </Button>
              </div>
            ) : null}
            {r.status === 'insufficient_evidence' ? (
              <Card className="border-dashed">
                <CardContent className="flex items-start gap-4 p-6">
                  <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted">
                    <CircleHelp className="size-5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="font-semibold">Not enough evidence</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {r.message} {r.retrieved.length > 0 ? `${r.retrieved.length} sources were searched, but none explained this with a verifiable quote.` : 'No relevant sources were found.'}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {canEdit ? (
                        <Button asChild size="sm" variant="outline">
                          <Link href="/sources/connect">Connect a source</Link>
                        </Button>
                      ) : null}
                      {canEdit ? (
                        <Button asChild size="sm" variant="ghost">
                          <Link href="/sources/upload">Paste the thread or doc</Link>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="flex items-center gap-2 text-lg font-semibold">
                      <span className="grid size-7 place-items-center rounded-lg bg-brand">
                        <Sparkles className="size-4 text-white" />
                      </span>
                      Answer
                    </h2>
                    <ConfidenceBadge confidence={r.confidence} />
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      {sourceKinds.map((k) => (
                        <SourceIcon key={k} kind={k} />
                      ))}
                      <span className="ml-1">
                        {r.claims.length} claim{r.claims.length === 1 ? '' : 's'} · {r.retrieved.length} searched
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Tooltip content="Copy answer with sources">
                      <Button size="icon-sm" variant="ghost" onClick={copy} aria-label="Copy answer">
                        {copied ? <Check className="text-success" /> : <Copy />}
                      </Button>
                    </Tooltip>
                    <Tooltip content="Run again with the latest sources">
                      <Button size="icon-sm" variant="ghost" onClick={() => submit(state.question ?? question, { refresh: true })} aria-label="Re-run">
                        <RefreshCw />
                      </Button>
                    </Tooltip>
                  </div>
                </div>
                <ClaimList claims={r.claims} />
                <p className="text-xs text-muted-foreground">Hover a citation number to highlight its source. Answered by {r.provider}.</p>
              </>
            )}
            {r.fallbackReason ? <p className="text-xs text-muted-foreground">Answered by the offline model because the external AI was unavailable ({r.fallbackReason}).</p> : null}
            {r.quarantinedCount > 0 || (r.validation && r.validation.droppedClaims.length > 0) ? (
              <Alert variant="warning" icon={false}>
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                  <div className="text-sm">
                    <p className="font-medium">Safety checks applied</p>
                    {r.quarantinedCount > 0 ? <p className="text-muted-foreground">{r.quarantinedCount} retrieved chunk(s) looked like prompt injection and were never shown to the model.</p> : null}
                    {r.validation && r.validation.droppedClaims.length > 0 ? (
                      <p className="text-muted-foreground">{r.validation.droppedClaims.length} model claim(s) were removed because their citations could not be verified.</p>
                    ) : null}
                  </div>
                </div>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </div>

      <Card className="h-fit lg:sticky lg:top-20">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <History className="size-4 text-muted-foreground" /> Asked in this workspace
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-0.5 px-3">
          {history.length === 0 ? <p className="px-2 pb-2 text-sm text-muted-foreground">No questions yet. Yours will appear here for the whole team.</p> : null}
          {history.map((h) => (
            <button
              key={h.key}
              type="button"
              disabled={pending}
              onClick={() => reopen(h)}
              className={cn(
                'group flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] transition hover:bg-accent/60 disabled:opacity-50',
                state.question && norm(state.question) === norm(h.question) && 'bg-accent/60',
              )}
            >
              <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', h.status === 'answered' ? 'bg-success' : 'bg-muted-foreground/40')} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 leading-snug group-hover:text-primary">{h.question}</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {h.status === 'answered' ? 'answered' : 'not enough evidence'}
                  {h.times > 1 ? ` · ${h.times}×` : ''} · {formatRelative(h.lastAskedAt)}
                </span>
              </span>
            </button>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
