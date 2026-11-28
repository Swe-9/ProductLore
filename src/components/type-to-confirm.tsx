'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/**
 * "Type X to confirm" field for destructive actions. The phrase must be typed
 * by hand: paste, drag-and-drop and autofill are blocked, so the person reads
 * what they are about to delete instead of copying it from the label.
 * Calls `onMatch` with whether the typed text matches exactly.
 */
export function TypeToConfirm({ phrase, name = 'confirm', onMatch, className, id }: { phrase: string; name?: string; onMatch: (ok: boolean) => void; className?: string; id?: string }) {
  const [value, setValue] = useState('')
  const [blocked, setBlocked] = useState(false)
  const block = (e: React.SyntheticEvent) => {
    e.preventDefault()
    setBlocked(true)
  }
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <Input
        id={id}
        name={name}
        value={value}
        onChange={(e) => {
          // Reject multi-character jumps (paste via the context menu or autofill).
          const next = e.target.value
          if (next.length - value.length > 1) {
            setBlocked(true)
            return
          }
          setValue(next)
          setBlocked(false)
          onMatch(next === phrase)
        }}
        onPaste={block}
        onDrop={block}
        onDragOver={(e) => e.preventDefault()}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        aria-describedby={blocked ? `${name}-hint` : undefined}
      />
      {blocked ? (
        <p id={`${name}-hint`} className="text-[11px] text-warning-foreground" role="status">
          Please type it out. Pasting is turned off here.
        </p>
      ) : null}
    </div>
  )
}

/** The phrase shown in a label, rendered so it can't be selected and copied. */
export function ConfirmPhrase({ children }: { children: string }) {
  return (
    <span className="select-none rounded bg-muted px-1 font-mono text-foreground" onCopy={(e) => e.preventDefault()} draggable={false}>
      {children}
    </span>
  )
}
