'use client'

import { useActionState, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FolderOpen, Search } from 'lucide-react'
import { type ConnectState, type FolderSearchState, connectSlackTokenAction, saveDriveFoldersAction, saveSlackChannelsAction, searchDriveFoldersAction } from '@/app/actions/assist'
import { ActionForm, FormMessage, SubmitButton } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Textarea } from '@/components/ui/input'
import type { SlackChannel } from '@/lib/integrations/manage'
import { formatDate } from '@/lib/utils'

export function SlackTokenForm() {
  const router = useRouter()
  const [state, action] = useActionState<ConnectState, FormData>(connectSlackTokenAction, {})
  useEffect(() => {
    if (state.connectorId) router.push(`/sources/connectors/${state.connectorId}?connected=1`)
  }, [state.connectorId, router])
  return (
    <form action={action} className="flex flex-col gap-2">
      <Field label="Bot User OAuth Token" hint="Slack app → OAuth & Permissions → Bot User OAuth Token (starts with xoxb-). Stored encrypted.">
        <Input name="botToken" type="password" autoComplete="off" placeholder="xoxb-…" required pattern="xoxb-.+" />
      </Field>
      <SubmitButton pendingText="Verifying with Slack…">Connect Slack</SubmitButton>
      <FormMessage state={state} />
    </form>
  )
}

export function SlackChannelPicker({ connectorId, channels, selected }: { connectorId: string; channels: SlackChannel[]; selected: string[] }) {
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState(new Set(selected))
  const shown = channels.filter((c) => c.name.includes(filter.toLowerCase().replace(/^#/, '')))
  return (
    <ActionForm action={saveSlackChannelsAction} className="flex flex-col gap-3">
      <input type="hidden" name="connectorId" value={connectorId} />
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter channels" className="pl-8" />
      </div>
      <div className="max-h-80 overflow-y-auto rounded-lg border">
        {shown.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No channels match.</p> : null}
        {shown.map((c) => (
          <label key={c.id} className="flex cursor-pointer items-center justify-between gap-2 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/40">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                name="channel"
                value={c.id}
                checked={picked.has(c.id)}
                onChange={(e) => {
                  const next = new Set(picked)
                  if (e.target.checked) next.add(c.id)
                  else next.delete(c.id)
                  setPicked(next)
                }}
              />
              <span className="font-medium">#{c.name}</span>
              {c.isPrivate ? <Badge variant="muted">private</Badge> : null}
            </span>
            <span className="text-xs text-muted-foreground">
              {c.isMember ? 'Productlore is a member' : c.isPrivate ? 'invite @Productlore first' : 'Productlore will join'} · {c.members} members
            </span>
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{picked.size} selected. The first sync reads the last 180 days.</span>
        <SubmitButton pendingText="Saving…">Save &amp; sync</SubmitButton>
      </div>
    </ActionForm>
  )
}

export function DriveFolderPicker({ connectorId, current }: { connectorId: string; current: { id: string; name: string }[] }) {
  const [search, searchAction] = useActionState<FolderSearchState, FormData>(searchDriveFoldersAction, {})
  const [picked, setPicked] = useState(new Map(current.map((f) => [f.id, f.name])))
  useEffect(() => {
    // Load recent folders on first render.
    const fd = new FormData()
    fd.set('connectorId', connectorId)
    fd.set('q', '')
    searchAction(fd)
  }, [connectorId, searchAction])
  const toggle = (id: string, name: string, on: boolean) => {
    const next = new Map(picked)
    if (on) next.set(id, name)
    else next.delete(id)
    setPicked(next)
  }
  return (
    <div className="flex flex-col gap-3">
      <form action={searchAction} className="flex gap-2">
        <input type="hidden" name="connectorId" value={connectorId} />
        <Input name="q" defaultValue={search.query} placeholder="Search folders by name" />
        <SubmitButton variant="outline" pendingText="Searching…">
          <Search /> Search
        </SubmitButton>
      </form>
      {search.error ? <p className="text-sm text-destructive">{search.error}</p> : null}
      <div className="max-h-72 overflow-y-auto rounded-lg border">
        {(search.folders ?? []).length === 0 ? <p className="p-3 text-sm text-muted-foreground">{search.folders ? 'No folders found.' : 'Loading folders…'}</p> : null}
        {(search.folders ?? []).map((f) => (
          <label key={f.id} className="flex cursor-pointer items-center justify-between gap-2 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/40">
            <span className="flex items-center gap-2">
              <input type="checkbox" checked={picked.has(f.id)} onChange={(e) => toggle(f.id, f.name, e.target.checked)} />
              <FolderOpen className="size-4 text-muted-foreground" />
              <span className="font-medium">{f.name}</span>
              {f.shared ? <Badge variant="muted">shared</Badge> : null}
            </span>
            <span className="text-xs text-muted-foreground">modified {formatDate(f.modifiedTime)}</span>
          </label>
        ))}
      </div>
      <ActionForm action={saveDriveFoldersAction} className="flex flex-col gap-2">
        <input type="hidden" name="connectorId" value={connectorId} />
        {[...picked.entries()].map(([id, name]) => (
          <input key={id} type="hidden" name="folder" value={`${id}::${name}`} />
        ))}
        <Field label="Or paste folder links" hint="One per line, e.g. https://drive.google.com/drive/folders/1AbC…">
          <Textarea name="folderUrls" rows={2} />
        </Field>
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {picked.size} folder(s) selected; subfolders are included. Docs, Slides, Sheets and text files are indexed.
          </span>
          <SubmitButton pendingText="Saving…">Save &amp; sync</SubmitButton>
        </div>
      </ActionForm>
    </div>
  )
}
