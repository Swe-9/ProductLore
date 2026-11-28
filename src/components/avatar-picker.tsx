'use client'

import { useRef, useState, useTransition } from 'react'
import { Camera, Check, Loader2, Shuffle, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { setAvatarAction } from '@/app/actions/auth'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Avatar } from '@/components/ui/overlay'
import { cn } from '@/lib/utils'

const STYLES = [
  { id: 'professional', label: 'Professional' },
  { id: 'portrait', label: 'Portrait' },
] as const

const choices = (style: string, base: string) => Array.from({ length: 8 }, (_, i) => `style:${style}:${`${base}-${i + 1}`.replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 64)}`)

/** Resize to a 256 px square (center crop) and encode as WebP/JPEG, under ~200 KB. */
async function toSquareDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('Could not read that image'))
      i.src = url
    })
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256)
    for (const q of [0.85, 0.7, 0.55]) {
      const out = canvas.toDataURL('image/webp', q)
      const data = out.startsWith('data:image/webp') ? out : canvas.toDataURL('image/jpeg', q)
      if (data.length < 270_000) return data
    }
    throw new Error('That image is too large even after resizing')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Profile picture picker: upload a photo, or choose a professional
 * illustrated avatar (two CC0 styles, rendered by the server).
 */
export function AvatarPicker({ name, src, userId }: { name: string; src: string | null; userId: string }) {
  const [open, setOpen] = useState(false)
  const [style, setStyle] = useState<(typeof STYLES)[number]['id']>('professional')
  const [seed, setSeed] = useState(name || userId)
  const [picked, setPicked] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const file = useRef<HTMLInputElement>(null)

  const save = (value: string, done?: () => void) =>
    start(async () => {
      const r = await setAvatarAction(value)
      if (r.error) toast.error(r.error)
      else {
        toast.success(r.message ?? 'Saved')
        done?.()
      }
    })

  const onFile = async (f: File | undefined) => {
    if (!f) return
    if (!/^image\/(png|jpeg|webp|gif|heic|heif)$/.test(f.type)) return toast.error('Choose a PNG, JPEG or WebP image')
    if (f.size > 15 * 1024 * 1024) return toast.error('That file is over 15 MB')
    try {
      save(await toSquareDataUrl(f), () => setOpen(false))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div className="flex items-center gap-4">
      <button type="button" onClick={() => setOpen(true)} className="group relative cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/30" aria-label="Change profile picture">
        <Avatar name={name} src={src} size="xl" />
        <span className="absolute inset-0 grid place-items-center rounded-full bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
          <Camera className="size-5" />
        </span>
      </button>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => file.current?.click()} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Camera />} Upload photo
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
            Choose avatar
          </Button>
          {src ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => save('')} disabled={pending}>
              <Trash2 /> Remove
            </Button>
          ) : null}
        </div>
        <p className="text-[11px] text-muted-foreground">PNG, JPEG or WebP. Cropped to a square and resized to 256 px in your browser.</p>
      </div>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void onFile(e.target.files?.[0] ?? undefined)} />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Profile picture</DialogTitle>
            <DialogDescription>Choose a professional avatar, or upload your own photo. Everyone in your workspaces sees it.</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1 rounded-lg border bg-muted/40 p-0.5 text-[13px]">
              {STYLES.map((s) => (
                <button key={s.id} type="button" onClick={() => setStyle(s.id)} className={cn('cursor-pointer rounded-md px-3 py-1 transition', style === s.id ? 'bg-card font-medium shadow-xs' : 'text-muted-foreground hover:text-foreground')}>
                  {s.label}
                </button>
              ))}
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => setSeed(Math.random().toString(36).slice(2, 10))}>
              <Shuffle /> More
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-3">
            {choices(style, seed).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setPicked(c)}
                className={cn('relative aspect-square cursor-pointer overflow-hidden rounded-2xl border-2 bg-muted transition hover:-translate-y-0.5 hover:shadow-md', picked === c ? 'border-primary ring-4 ring-primary/20' : 'border-transparent')}
                aria-label="Choose this avatar"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- server-rendered SVG preview */}
                <img src={`/api/avatar/preview?a=${encodeURIComponent(c)}`} alt="" width={120} height={120} className="size-full" loading="lazy" />
                {picked === c ? (
                  <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-primary text-white">
                    <Check className="size-3" />
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" onClick={() => file.current?.click()} disabled={pending}>
              <Camera /> Upload a photo instead
            </Button>
            <Button type="button" variant="brand" disabled={!picked || pending} onClick={() => picked && save(picked, () => setOpen(false))}>
              {pending ? <Loader2 className="animate-spin" /> : null} Use this avatar
            </Button>
          </div>
          <p className="text-[10.5px] text-muted-foreground">Avatar artwork: “Avataaars” by Pablo Stanley and “Personas” by Draftbit (CC BY 4.0), via DiceBear.</p>
        </DialogContent>
      </Dialog>
    </div>
  )
}
