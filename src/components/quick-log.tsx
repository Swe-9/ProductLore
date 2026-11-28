'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createContext, useActionState, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useFormStatus } from 'react-dom'
import { CheckCircle2, PenLine, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { type QuickSaveState, type StructureState, quickSaveDecisionAction, structureNoteAction } from '@/app/actions/assist'
import { CommandPalette } from '@/components/command-palette'
import { celebrate } from '@/components/celebrate'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Kbd } from '@/components/ui/dialog'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { Alert } from '@/components/ui/misc'

const QuickLogContext = createContext<{ open: () => void; openPalette: () => void; canEdit: boolean }>({ open: () => undefined, openPalette: () => undefined, canEdit: false })
export const useQuickLog = () => useContext(QuickLogContext)

export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

function isTyping(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null
  if (!t) return false
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)
}

/**
 * Global keyboard shortcuts + quick-log dialog.
 *   Cmd/Ctrl+K              command palette (search + actions)
 *   D or Cmd/Ctrl+Shift+D  log a decision      /  ask a question
 *   G then H/K/C/T/M/D/A/E/L/S/I   go to a section    ?  show shortcuts
 */
export function ShortcutsProvider({ children, canEdit, areas }: { children: React.ReactNode; canEdit: boolean; areas: { id: string; name: string }[] }) {
  const router = useRouter()
  const [logOpen, setLogOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const pendingG = useRef<number | null>(null)
  const open = useCallback(() => canEdit && setLogOpen(true), [canEdit])
  const openPalette = useCallback(() => setPaletteOpen(true), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        open()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || logOpen || helpOpen || paletteOpen) return
      const k = e.key.toLowerCase()
      if (pendingG.current !== null) {
        window.clearTimeout(pendingG.current)
        pendingG.current = null
        const dest: Record<string, string> = { d: '/decisions', a: '/assumptions', e: '/experiments', l: '/library', b: '/briefs', s: '/sources', h: '/dashboard', r: '/review', t: '/timeline', k: '/tasks', m: '/meetings', c: '/cycles', i: '/notifications', y: '/activity' }
        if (dest[k]) {
          e.preventDefault()
          router.push(dest[k])
        }
        return
      }
      if (k === 'd' && canEdit) {
        e.preventDefault()
        open()
      } else if (k === '/') {
        e.preventDefault()
        router.push('/ask?focus=1')
      } else if (k === 'g') {
        pendingG.current = window.setTimeout(() => (pendingG.current = null), 1200)
      } else if (e.key === '?') {
        e.preventDefault()
        setHelpOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, canEdit, router, logOpen, helpOpen, paletteOpen])

  return (
    <QuickLogContext.Provider value={{ open, openPalette, canEdit }}>
      {children}
      {canEdit ? <QuickLogDialog open={logOpen} onOpenChange={setLogOpen} areas={areas} /> : null}
      <ShortcutHelp open={helpOpen} onOpenChange={setHelpOpen} canEdit={canEdit} />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onLogDecision={open} canEdit={canEdit} />
    </QuickLogContext.Provider>
  )
}

export function QuickLogButton() {
  const { open, canEdit } = useQuickLog()
  const mod = useSyncExternalStore(
    () => () => undefined,
    () => (isMac() ? '⌘' : 'Ctrl'),
    () => 'Ctrl',
  )
  if (!canEdit) return null
  return (
    <Button size="sm" variant="brand" onClick={open} data-tour="log-decision" title="Log a decision (D)" aria-label="Log decision" className="max-sm:w-8 max-sm:px-0">
      <PenLine /> <span className="hidden sm:inline">Log decision</span>
      <span className="ml-0.5 hidden items-center gap-0.5 lg:inline-flex">
        <Kbd className="border-white/25 bg-white/15 text-white">{mod}</Kbd>
        <Kbd className="border-white/25 bg-white/15 text-white">⇧</Kbd>
        <Kbd className="border-white/25 bg-white/15 text-white">D</Kbd>
      </span>
    </Button>
  )
}

/** Header search trigger that opens the command palette. */
export function SearchTrigger() {
  const { openPalette } = useQuickLog()
  const mod = useSyncExternalStore(
    () => () => undefined,
    () => (isMac() ? '⌘' : 'Ctrl'),
    () => 'Ctrl',
  )
  return (
    <button
      type="button"
      data-tour="search"
      onClick={openPalette}
      className="group flex h-9 w-full max-w-sm cursor-pointer items-center gap-2 rounded-lg border bg-card/70 px-3 text-sm text-muted-foreground shadow-xs transition hover:border-primary/30 hover:bg-card hover:text-foreground"
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <span className="flex-1 truncate text-left">Search or jump to…</span>
      <span className="hidden items-center gap-0.5 sm:inline-flex">
        <Kbd>{mod}</Kbd>
        <Kbd>K</Kbd>
      </span>
    </button>
  )
}

function StructureButton() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" disabled={pending}>
      <Sparkles /> {pending ? 'Structuring…' : 'Structure with AI'}
    </Button>
  )
}

function SaveButton() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Saving…' : 'Save decision'}
    </Button>
  )
}

function QuickLogDialog({ open, onOpenChange, areas }: { open: boolean; onOpenChange: (v: boolean) => void; areas: { id: string; name: string }[] }) {
  const [structured, structureAction] = useActionState<StructureState, FormData>(structureNoteAction, {})
  const [saved, saveAction] = useActionState<QuickSaveState, FormData>(quickSaveDecisionAction, {})
  const [step, setStep] = useState<'note' | 'review' | 'done'>('note')
  const [round, setRound] = useState(0)
  const [manual, setManual] = useState(false)
  const lastStructured = useRef(structured)
  const lastSaved = useRef(saved)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const router = useRouter()

  useEffect(() => {
    if (structured !== lastStructured.current && structured.draft) setStep('review')
    lastStructured.current = structured
  }, [structured])
  useEffect(() => {
    if (saved !== lastSaved.current && saved.ok) {
      setStep('done')
      celebrate()
      toast.success('Decision logged', {
        description: 'Indexed for Ask why in a few seconds.',
        action: saved.decisionId ? { label: 'Open', onClick: () => router.push(`/decisions/${saved.decisionId}`) } : undefined,
      })
    }
    lastSaved.current = saved
  }, [saved, router])

  const reset = () => {
    setStep('note')
    setManual(false)
    setRound((r) => r + 1)
  }
  const d = manual ? undefined : structured.draft
  const today = new Date().toISOString().slice(0, 10)

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v && step === 'done') reset()
      }}
    >
      <DialogContent onOpenAutoFocus={(e) => (e.preventDefault(), noteRef.current?.focus())}>
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          {(['note', 'review', 'done'] as const).map((s, i) => (
            <span key={s} className="flex items-center gap-1.5">
              <span
                className={
                  step === s
                    ? 'grid size-5 place-items-center rounded-full bg-brand text-[10px] text-white'
                    : (['note', 'review', 'done'].indexOf(step) > i ? 'grid size-5 place-items-center rounded-full bg-success text-[10px] text-white' : 'grid size-5 place-items-center rounded-full bg-muted text-[10px]')
                }
              >
                {i + 1}
              </span>
              <span className={step === s ? 'text-foreground' : ''}>{['Describe', 'Review', 'Saved'][i]}</span>
              {i < 2 ? <span className="mx-1 h-px w-6 bg-border" /> : null}
            </span>
          ))}
        </div>
        <DialogHeader>
          <DialogTitle>Log a decision</DialogTitle>
          <DialogDescription>
            {step === 'note'
              ? 'Paste a Slack thread or write a sentence or two. AI drafts the fields; you review before anything is saved.'
              : step === 'review'
                ? `Review and edit${!manual && structured.provider ? ` (drafted by ${structured.provider})` : ''}. Nothing is saved until you click Save.`
                : 'Saved to your decision log.'}
          </DialogDescription>
        </DialogHeader>

        {step === 'note' ? (
          <form action={structureAction} className="flex flex-col gap-3">
            <Textarea
              ref={noteRef}
              name="note"
              defaultValue={structured.text}
              rows={7}
              maxLength={6000}
              placeholder="We decided to ship SAML SSO before starting SOC 2 because 7 of the last 10 lost deals cited SSO. Considered doing SOC 2 first or both in parallel. Assumes SSO is the main enterprise blocker."
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit()
              }}
            />
            {structured.error ? <Alert variant="destructive">{structured.error}</Alert> : null}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="cursor-pointer text-sm text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setManual(true)
                  setStep('review')
                }}
              >
                Fill in fields manually
              </button>
              <div className="flex items-center gap-2">
                <span className="hidden text-xs text-muted-foreground sm:inline">
                  <Kbd>{isMac() ? '⌘' : 'Ctrl'}</Kbd> <Kbd>↵</Kbd>
                </span>
                <StructureButton />
              </div>
            </div>
          </form>
        ) : step === 'review' ? (
          <form action={saveAction} key={`${round}-${manual}`} className="grid gap-3 md:grid-cols-2">
            <Field label="Decision" className="md:col-span-2">
              <Input name="title" defaultValue={d?.title} required minLength={3} maxLength={200} autoFocus />
            </Field>
            <Field label="Context" className="md:col-span-2">
              <Textarea name="context" defaultValue={d?.context} rows={2} />
            </Field>
            <Field label="Options considered" hint="One per line">
              <Textarea name="options" defaultValue={d?.options.map((o) => o.title).join('\n')} rows={3} />
            </Field>
            <Field label="Assumptions to watch" hint="One per line; Productlore flags contradicting evidence">
              <Textarea name="assumptions" defaultValue={d?.assumptions.join('\n')} rows={3} />
            </Field>
            <Field label="Choice" className="md:col-span-2">
              <Input name="choice" defaultValue={d?.choice} maxLength={1000} />
            </Field>
            <Field label="Rationale" className="md:col-span-2">
              <Textarea name="rationale" defaultValue={d?.rationale} rows={3} />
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
            <Field label="Decided on">
              <Input name="decidedAt" type="date" defaultValue={today} />
            </Field>
            {saved.error ? (
              <Alert variant="destructive" className="md:col-span-2">
                {saved.error}
              </Alert>
            ) : null}
            <div className="flex justify-between md:col-span-2">
              <Button type="button" variant="ghost" onClick={() => setStep('note')}>
                Back
              </Button>
              <SaveButton />
            </div>
          </form>
        ) : (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <CheckCircle2 className="size-8 text-success" />
            <p className="font-medium">Decision logged</p>
            <div className="flex gap-2">
              {saved.decisionId ? (
                <Button asChild variant="outline" onClick={() => onOpenChange(false)}>
                  <Link href={`/decisions/${saved.decisionId}`}>Open decision</Link>
                </Button>
              ) : null}
              <Button onClick={reset}>Log another</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ShortcutHelp({ open, onOpenChange, canEdit }: { open: boolean; onOpenChange: (v: boolean) => void; canEdit: boolean }) {
  const rows: [React.ReactNode, string][] = [
    ...(canEdit
      ? ([
          [<Kbd key="d">D</Kbd>, 'Log a decision'],
          [
            <span key="cd" className="flex gap-0.5">
              <Kbd>{isMac() ? '⌘' : 'Ctrl'}</Kbd>
              <Kbd>⇧</Kbd>
              <Kbd>D</Kbd>
            </span>,
            'Log a decision (works while typing)',
          ],
        ] as [React.ReactNode, string][])
      : []),
    [<Kbd key="s">/</Kbd>, 'Ask why'],
    [
      <span key="gH" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>H</Kbd>
      </span>,
      'Go to Home',
    ],
    [
      <span key="gK" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>K</Kbd>
      </span>,
      'Go to Work board',
    ],
    [
      <span key="gC" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>C</Kbd>
      </span>,
      'Go to Cycles',
    ],
    [
      <span key="gT" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>T</Kbd>
      </span>,
      'Go to Roadmap',
    ],
    [
      <span key="gM" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>M</Kbd>
      </span>,
      'Go to Meetings',
    ],
    [
      <span key="gD" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>D</Kbd>
      </span>,
      'Go to Decisions',
    ],
    [
      <span key="gA" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>A</Kbd>
      </span>,
      'Go to Assumptions',
    ],
    [
      <span key="gE" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>E</Kbd>
      </span>,
      'Go to Experiments',
    ],
    [
      <span key="gL" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>L</Kbd>
      </span>,
      'Go to Knowledge',
    ],
    [
      <span key="gS" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>S</Kbd>
      </span>,
      'Go to Sources',
    ],
    [
      <span key="gY" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>Y</Kbd>
      </span>,
      'Go to Activity',
    ],
    [
      <span key="gI" className="flex gap-0.5">
        <Kbd>G</Kbd>
        <Kbd>I</Kbd>
      </span>,
      'Go to Inbox',
    ],
    [<Kbd key="q">?</Kbd>, 'Show this help'],
  ]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>In Slack, type /decision to log without leaving the conversation.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {rows.map(([k, label], i) => (
            <div key={i} className="flex items-center justify-between gap-4 text-sm">
              <span className="text-muted-foreground">{label}</span>
              {k}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
