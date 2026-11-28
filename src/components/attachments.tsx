'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import { FileSpreadsheet, FileText, ImageIcon, Loader2, Paperclip, Trash2, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { attachFileAction, deleteAttachmentAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import type { FormState } from '@/lib/actions'
import { checkUpload } from '@/lib/files/limits'
import { cn } from '@/lib/utils'

export interface AttachmentRow {
  id: string
  file_name: string
  mime: string
  bytes: number
  caption: string
  data_url: string | null
  document_id: string | null
  created_at: string
  author: string | null
}

const ACCEPT = '.pdf,.docx,.xlsx,.csv,.tsv,.txt,.md,.json,.html,.png,.jpg,.jpeg,.webp,.gif'

function kb(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

function FileIcon({ name, mime }: { name: string; mime: string }) {
  if (mime.startsWith('image/')) return <ImageIcon className="size-4" />
  if (/\.(csv|tsv|xlsx)$/i.test(name)) return <FileSpreadsheet className="size-4" />
  return <FileText className="size-4" />
}

/** Drop zone + list of files attached to a decision, assumption or experiment. */
export function Attachments({ target, targetId, items, canEdit }: { target: 'decision' | 'assumption' | 'experiment'; targetId: string; items: AttachmentRow[]; canEdit: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev: FormState, fd: FormData) => {
    const r = await attachFileAction(prev, fd)
    if (r.ok) setFile(null)
    return r
  }, {})
  const [drag, setDrag] = useState(false)
  const [preview, setPreview] = useState<AttachmentRow | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const last = useRef(state)
  useEffect(() => {
    if (state === last.current) return
    last.current = state
    if (state.ok) {
      toast.success(state.message ?? 'Attached')
      form.current?.reset()
    }
  }, [state])

  const pick = (f: File | undefined | null) => {
    if (!f) return
    const why = checkUpload(f)
    if (why) {
      if (input.current) input.current.value = ''
      setFile(null)
      toast.error(why)
      return
    }
    setFile(f)
    if (input.current) {
      const dt = new DataTransfer()
      dt.items.add(f)
      input.current.files = dt.files
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {items.length ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {items.map((a) => (
            <li key={a.id} className="group flex items-center gap-3 rounded-lg border bg-card p-2">
              {a.data_url ? (
                <button type="button" onClick={() => setPreview(a)} className="size-12 shrink-0 cursor-zoom-in overflow-hidden rounded-md border bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.data_url} alt={a.caption || a.file_name} className="size-full object-cover" />
                </button>
              ) : (
                <span className="grid size-12 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                  <FileIcon name={a.file_name} mime={a.mime} />
                </span>
              )}
              <span className="min-w-0 flex-1">
                {a.document_id ? (
                  <a href={`/sources/${a.document_id}`} className="block truncate text-[13px] font-medium hover:text-primary">
                    {a.file_name}
                  </a>
                ) : (
                  <span className="block truncate text-[13px] font-medium">{a.file_name}</span>
                )}
                <span className="block truncate text-[11px] text-muted-foreground">
                  {a.caption ? `${a.caption} · ` : ''}
                  {kb(a.bytes)}
                  {a.document_id ? ' · indexed' : ''}
                  {a.author ? ` · ${a.author}` : ''}
                </span>
              </span>
              {canEdit ? (
                <form action={deleteAttachmentAction}>
                  <input type="hidden" name="id" value={a.id} />
                  <Button size="icon-sm" variant="ghost" type="submit" aria-label={`Remove ${a.file_name}`} className="text-muted-foreground opacity-0 transition hover:text-destructive group-hover:opacity-100">
                    <Trash2 />
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No files yet.</p>
      )}

      {canEdit ? (
        <form ref={form} action={action} className="flex flex-col gap-2">
          <input type="hidden" name="target" value={target} />
          <input type="hidden" name="targetId" value={targetId} />
          <label
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              pick(e.dataTransfer.files[0])
            }}
            className={cn('flex cursor-pointer items-center gap-3 rounded-lg border border-dashed px-3 py-3 text-sm transition hover:border-primary/50 hover:bg-primary/[0.03]', drag && 'border-primary bg-primary/5')}
          >
            <span className="grid size-8 place-items-center rounded-md bg-primary/10 text-primary">
              <Upload className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{file ? file.name : 'Drop a file or click to attach'}</span>
              <span className="block text-[11px] text-muted-foreground">{file ? kb(file.size) : 'PDF, Word, Excel, CSV, text or images · up to 10 MB (images 3 MB)'}</span>
            </span>
            <input ref={input} type="file" name="file" accept={ACCEPT} className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
          </label>
          {file ? (
            <div className="flex gap-2">
              <input name="caption" maxLength={300} placeholder="Caption (optional), e.g. Funnel chart from the Q1 readout" className="h-9 flex-1 rounded-lg border bg-card px-3 text-sm outline-none focus:border-primary/60" />
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <Paperclip />} Attach
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear" onClick={() => (form.current?.reset(), setFile(null))}>
                <X />
              </Button>
            </div>
          ) : null}
          {state.error ? <p className="text-xs text-destructive">{state.error}</p> : null}
        </form>
      ) : null}

      {preview ? (
        <div role="dialog" aria-label={preview.file_name} className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-6" onClick={() => setPreview(null)}>
          <figure className="max-h-full max-w-5xl" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview.data_url!} alt={preview.caption || preview.file_name} className="max-h-[80vh] rounded-lg shadow-2xl" />
            <figcaption className="mt-2 text-center text-sm text-white/90">{preview.caption || preview.file_name}</figcaption>
          </figure>
        </div>
      ) : null}
    </div>
  )
}
