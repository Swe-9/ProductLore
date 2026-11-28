'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { Loader2, MessageSquare, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { addCommentAction, deleteCommentAction, listCommentsAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Avatar } from '@/components/ui/overlay'
import type { CommentRow, CommentTarget } from '@/lib/services/comments'
import { cn, formatRelative } from '@/lib/utils'

const MENTION = /@\[([^\]]{1,120})\]\(([0-9a-f-]{36})\)/g

/** Renders a comment body with @mentions highlighted (plain text otherwise; never HTML). */
function Body({ text }: { text: string }) {
  const parts: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(MENTION)) {
    if (m.index! > last) parts.push(text.slice(last, m.index))
    parts.push(
      <span key={m.index} className="rounded bg-primary/10 px-1 font-medium text-primary">
        @{m[1]}
      </span>,
    )
    last = m.index! + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">{parts}</p>
}

/**
 * Comment thread with @mentions. Type "@" to pick a teammate; mentioned
 * people (and the thread's participants) get a notification.
 */
export function Comments({ target, targetId, initial, members, me }: { target: CommentTarget; targetId: string; initial?: CommentRow[]; members: { id: string; name: string }[]; me: string }) {
  const [items, setItems] = useState<CommentRow[] | null>(initial ?? null)
  const [text, setText] = useState('')
  const [picker, setPicker] = useState<{ q: string; at: number } | null>(null)
  const [sel, setSel] = useState(0)
  const [pending, start] = useTransition()
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (initial) return
    let live = true
    listCommentsAction(target, targetId).then((r) => live && setItems(r))
    return () => {
      live = false
    }
  }, [target, targetId, initial])

  const matches = useMemo(() => (picker ? members.filter((m) => m.name.toLowerCase().includes(picker.q.toLowerCase())).slice(0, 6) : []), [picker, members])

  const onChange = (v: string) => {
    setText(v)
    const pos = ref.current?.selectionStart ?? v.length
    const m = /(^|\s)@([\w .'-]{0,30})$/.exec(v.slice(0, pos))
    setPicker(m ? { q: m[2]!, at: pos - m[2]!.length - 1 } : null)
    setSel(0)
  }
  const choose = (u: { id: string; name: string }) => {
    if (!picker) return
    const pos = ref.current?.selectionStart ?? text.length
    const token = `@[${u.name}](${u.id}) `
    setText(text.slice(0, picker.at) + token + text.slice(pos))
    setPicker(null)
    requestAnimationFrame(() => ref.current?.focus())
  }
  const send = () =>
    start(async () => {
      const body = text.trim()
      if (!body) return
      const r = await addCommentAction(target, targetId, body)
      if (r.error) {
        toast.error(r.error)
        return
      }
      setText('')
      setItems(await listCommentsAction(target, targetId))
    })
  const remove = (id: string) =>
    start(async () => {
      const r = await deleteCommentAction(id)
      if (r.error) toast.error(r.error)
      else setItems((xs) => (xs ?? []).filter((x) => x.id !== id))
    })

  return (
    <div className="flex flex-col gap-3">
      {items === null ? (
        <div className="flex flex-col gap-2">
          <div className="skeleton h-10 w-full" />
          <div className="skeleton h-10 w-4/5" />
        </div>
      ) : items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <MessageSquare className="size-4" /> No comments yet. Start the discussion.
        </p>
      ) : (
        <ol className="flex flex-col gap-3">
          {items.map((c) => (
            <li key={c.id} className="group flex gap-3">
              <Avatar name={c.author_name ?? '?'} userId={c.author_id} size="sm" className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{c.author_name ?? 'Former member'}</span>{' '}
                  <time dateTime={c.created_at} title={new Date(c.created_at).toLocaleString()} suppressHydrationWarning>
                    {formatRelative(c.created_at)}
                  </time>
                  {c.edited_at ? ' · edited' : ''}
                  {c.author_id === me ? (
                    <button type="button" onClick={() => remove(c.id)} aria-label="Delete comment" className="ml-auto cursor-pointer opacity-0 transition hover:text-destructive group-hover:opacity-100">
                      <Trash2 className="size-3.5" />
                    </button>
                  ) : null}
                </p>
                <Body text={c.body} />
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="relative">
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (picker && matches.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
                return
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault()
                choose(matches[sel]!)
                return
              }
              if (e.key === 'Escape') {
                setPicker(null)
                return
              }
            }
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              send()
            }
          }}
          rows={2}
          maxLength={5000}
          placeholder="Write a comment… use @ to mention a teammate"
          className="w-full resize-y rounded-lg border bg-card px-3 py-2 pr-12 text-[13.5px] outline-none focus:border-primary/60 focus:ring-4 focus:ring-ring/15"
        />
        <Button size="icon-sm" variant="brand" onClick={send} disabled={pending || !text.trim()} aria-label="Post comment" className="absolute bottom-2.5 right-2">
          {pending ? <Loader2 className="animate-spin" /> : <Send />}
        </Button>
        {picker && matches.length ? (
          <ul role="listbox" className="absolute bottom-full left-0 z-20 mb-1 w-64 overflow-hidden rounded-lg border bg-popover p-1 shadow-lg">
            {matches.map((m, i) => (
              <li key={m.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i === sel}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    choose(m)
                  }}
                  className={cn('flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', i === sel && 'bg-accent')}
                >
                  <Avatar name={m.name} userId={m.id} size="xs" /> {m.name}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-1 text-[11px] text-muted-foreground">⌘/Ctrl + Enter to post</p>
      </div>
    </div>
  )
}
