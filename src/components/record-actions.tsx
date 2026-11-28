'use client'

import { useState, useTransition } from 'react'
import { Check, Copy, Download, FileText, Link2, Loader2, Printer, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { createShareLinkAction } from '@/app/actions/workspace'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/overlay'
import type { ShareTarget } from '@/lib/services/shares'

/** Share (read-only link) + Export menu for a record header. */
export function RecordActions({ target, id, title, canShare, exportable = true }: { target: ShareTarget; id: string | null; title: string; canShare: boolean; exportable?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {canShare ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Share2 /> Share
        </Button>
      ) : null}
      {exportable && target === 'decision' && id ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">
              <Download /> Export
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Export this decision</DropdownMenuLabel>
            <DropdownMenuItem asChild>
              <a href={`/api/export?format=html&what=decision&id=${id}`} target="_blank" rel="noopener">
                <Printer /> PDF (print view)
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={`/api/export?format=md&what=decision&id=${id}`}>
                <FileText /> Markdown (.md)
              </a>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {open ? <ShareDialog target={target} id={id} title={title} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

export function ShareDialog({ target, id, title, onClose }: { target: ShareTarget; id: string | null; title: string; onClose: () => void }) {
  const [expiry, setExpiry] = useState<string>('30')
  const [url, setUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [pending, start] = useTransition()
  const create = () =>
    start(async () => {
      const r = await createShareLinkAction(target, id, expiry === 'never' ? null : Number(expiry))
      if (r.error) toast.error(r.error)
      else setUrl(r.url!)
    })
  const copy = async () => {
    if (!url) return
    await navigator.clipboard.writeText(url)
    setCopied(true)
    toast.success('Link copied')
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share a read-only link</DialogTitle>
          <DialogDescription>
            Anyone with the link can view <b className="text-foreground">{title}</b> without signing in. They can&apos;t see anything else in this workspace, and you can revoke the link at any time in Settings → Shared links.
          </DialogDescription>
        </DialogHeader>
        {url ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="h-10 min-w-0 flex-1 rounded-lg border bg-muted/40 px-3 font-mono text-xs" />
              <Button onClick={copy} variant="brand">
                {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">This link is shown only once. Create a new one if you lose it.</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">
              Link expires
              <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className="h-10 rounded-lg border bg-card px-3 text-sm">
                <option value="7">in 7 days</option>
                <option value="30">in 30 days</option>
                <option value="90">in 90 days</option>
                <option value="never">never</option>
              </select>
            </label>
            <Button onClick={create} disabled={pending} variant="brand">
              {pending ? <Loader2 className="animate-spin" /> : <Link2 />} Create link
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
