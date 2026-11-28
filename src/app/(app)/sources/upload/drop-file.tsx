'use client'

import { useRef, useState } from 'react'
import { FileSpreadsheet, FileText, ImageIcon, Upload, X } from 'lucide-react'
import { checkUpload } from '@/lib/files/limits'
import { cn } from '@/lib/utils'

const ACCEPT = '.pdf,.docx,.xlsx,.csv,.tsv,.txt,.md,.markdown,.json,.html,.htm,.png,.jpg,.jpeg,.webp,.gif'
const KINDS = [
  { icon: FileText, label: 'PDF, Word, text, Markdown' },
  { icon: FileSpreadsheet, label: 'CSV, Excel' },
  { icon: ImageIcon, label: 'Screenshots & images' },
]

/** Drag-and-drop file field for the "Add a source" form. */
export function DropFile() {
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const pick = (f: File | undefined | null) => {
    if (!f || !input.current) return
    const why = checkUpload(f)
    if (why) {
      // Never send a file the server will refuse (an oversized upload would otherwise hang).
      input.current.value = ''
      setFile(null)
      setProblem(why)
      return
    }
    setProblem(null)
    const dt = new DataTransfer()
    dt.items.add(f)
    input.current.files = dt.files
    setFile(f)
  }
  return (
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
      className={cn('flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center transition hover:border-primary/50 hover:bg-primary/[0.03]', drag && 'border-primary bg-primary/5')}
    >
      <span className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
        <Upload className="size-5" />
      </span>
      {file ? (
        <span className="flex items-center gap-2 text-sm font-medium">
          {file.name} <span className="font-normal text-muted-foreground">· {Math.max(1, Math.round(file.size / 1024))} KB</span>
          <button
            type="button"
            aria-label="Remove file"
            onClick={(e) => {
              e.preventDefault()
              if (input.current) input.current.value = ''
              setFile(null)
            }}
            className="grid size-6 place-items-center rounded hover:bg-accent"
          >
            <X className="size-3.5" />
          </button>
        </span>
      ) : (
        <span>
          <span className="block text-sm font-medium">Drop a file here, or click to browse</span>
          <span className="block text-xs text-muted-foreground">Up to 10 MB (images 3 MB). Text is extracted and screened before indexing.</span>
        </span>
      )}
      <span className="flex flex-wrap justify-center gap-2">
        {KINDS.map((k) => (
          <span key={k.label} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            <k.icon className="size-3" /> {k.label}
          </span>
        ))}
      </span>
      {problem ? (
        <span role="status" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">
          {problem} The file was not attached.
        </span>
      ) : null}
      <input ref={input} name="file" type="file" accept={ACCEPT} className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
    </label>
  )
}
