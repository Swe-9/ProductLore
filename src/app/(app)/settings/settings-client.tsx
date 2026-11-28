'use client'

import { cn } from '@/lib/utils'
import { ConfirmPhrase, TypeToConfirm } from '@/components/type-to-confirm'
import { useActionState, useState } from 'react'
import { KeyRound, Loader2, LogOut, Pencil, Trash2 } from 'lucide-react'
import { deleteWorkspaceAction, leaveWorkspaceAction, signOutOtherSessionsAction } from '@/app/actions/auth'
import { deleteAreaAction, reindexAction, saveConnectorAction, updateAreaAction } from '@/app/actions/workspace'
import { removeAiKeyAction, saveAiKeyAction, setExternalAiAction } from '@/app/actions/assist'
import { ActionForm, FormMessage, SubmitButton } from '@/components/form'
import { Button } from '@/components/ui/button'
import { ShareDialog } from '@/components/record-actions'
import { Field, Input, Select } from '@/components/ui/input'
import type { FormState } from '@/lib/actions'

export function ConnectorForm({ areas }: { areas: { id: string; name: string }[] }) {
  const [kind, setKind] = useState<'slack' | 'gdrive' | 'jira' | 'linear' | 'notion' | 'confluence'>('linear')
  return (
    <ActionForm action={saveConnectorAction} className="flex flex-col gap-3 rounded-lg border p-4" resetOnSuccess>
      <p className="text-sm font-medium">Add connector</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Type">
          <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="slack">Slack</option>
            <option value="gdrive">Google Drive</option>
            <option value="jira">Jira Cloud</option>
            <option value="linear">Linear</option>
            <option value="notion">Notion</option>
            <option value="confluence">Confluence Cloud</option>
          </Select>
        </Field>
        <Field label="Name">
          <Input name="name" required maxLength={120} placeholder="#product channels" />
        </Field>
      </div>
      {kind === 'slack' ? (
        <>
          <Field label="Bot token" hint="Needs channels:history and channels:read scopes.">
            <Input name="botToken" type="password" placeholder="xoxb-…" required autoComplete="off" />
          </Field>
          <Field label="Channel IDs" hint="Comma or space separated, e.g. C0123ABCD">
            <Input name="channelIds" required />
          </Field>
          <Field label="Slack workspace subdomain (for links)">
            <Input name="workspaceDomain" placeholder="your-team" />
          </Field>
        </>
      ) : kind === 'gdrive' ? (
        <>
          <Field label="OAuth refresh token" hint="drive.readonly scope; uses GOOGLE_CLIENT_ID/SECRET from the server environment.">
            <Input name="refreshToken" type="password" required autoComplete="off" />
          </Field>
          <Field label="Folder IDs">
            <Input name="folderIds" required />
          </Field>
        </>
      ) : kind === 'linear' ? (
        <>
          <Field label="Personal API key" hint="Linear → Settings → Security & access → Personal API keys. Read-only access is enough.">
            <Input name="apiKey" type="password" placeholder="lin_api_…" required autoComplete="off" />
          </Field>
          <Field label="Team keys (optional)" hint="Comma separated, e.g. ENG, GROW. Empty = all teams the key can see.">
            <Input name="teamKeys" placeholder="ENG, GROW" />
          </Field>
        </>
      ) : kind === 'notion' ? (
        <>
          <Field label="Internal integration secret" hint="notion.so/my-integrations → New integration, then share the pages with it (… → Connections).">
            <Input name="token" type="password" placeholder="ntn_… or secret_…" required autoComplete="off" />
          </Field>
          <Field label="Search filter (optional)" hint="Only pages whose title matches, e.g. PRD. Empty = every page shared with the integration.">
            <Input name="query" placeholder="PRD" />
          </Field>
        </>
      ) : kind === 'confluence' ? (
        <>
          <Field label="Site URL">
            <Input name="baseUrl" type="url" placeholder="https://your-team.atlassian.net" required />
          </Field>
          <Field label="CQL" hint="Which pages to import.">
            <Input name="cql" placeholder='space = PROD and type = page' />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Account email">
              <Input name="email" type="email" required />
            </Field>
            <Field label="API token">
              <Input name="apiToken" type="password" required autoComplete="off" />
            </Field>
          </div>
        </>
      ) : (
        <>
          <Field label="Site URL">
            <Input name="baseUrl" type="url" placeholder="https://your-team.atlassian.net" required />
          </Field>
          <Field label="JQL">
            <Input name="jql" placeholder="project = PROD AND labels = decision" required />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Account email">
              <Input name="email" type="email" required />
            </Field>
            <Field label="API token">
              <Input name="apiToken" type="password" required autoComplete="off" />
            </Field>
          </div>
        </>
      )}
      {kind === 'linear' || kind === 'jira' ? (
        <label className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
          <input type="checkbox" name="syncTasks" defaultChecked className="mt-0.5 accent-primary" />
          <span>
            <span className="block font-medium">Two-way sync issues with Tasks</span>
            <span className="block text-xs text-muted-foreground">Issues appear on the Productlore board and stay in sync both ways (title, status, due date), so the team can switch over gradually.</span>
          </span>
        </label>
      ) : null}
      <Field label="Default product area">
        <Select name="areaId" defaultValue="">
          <option value="">None</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      <SubmitButton variant="outline">Save &amp; sync</SubmitButton>
    </ActionForm>
  )
}

export function ReindexButton() {
  const [state, action] = useActionState<FormState, FormData>(() => reindexAction(), {})
  return (
    <form action={action} className="mt-2 flex flex-col gap-2">
      <SubmitButton variant="outline" size="sm" pendingText="Queuing…">
        Re-index workspace
      </SubmitButton>
      <FormMessage state={state} />
    </form>
  )
}

export function ExternalAiToggle({ enabled }: { enabled: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(setExternalAiAction, {})
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="enabled" value={enabled ? 'false' : 'true'} />
      <div className="flex items-center justify-between gap-2">
        <span>
          External AI for this workspace: <span className="font-medium text-foreground">{enabled ? 'on' : 'off (fully offline)'}</span>
        </span>
        <SubmitButton size="sm" variant="outline" pendingText="Updating…">
          {enabled ? 'Turn off' : 'Turn on'}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  )
}

// ---------------------------------------------------------------------------
// Workspace + account management
// ---------------------------------------------------------------------------

export function DeleteAreaButton({ id, name }: { id: string; name: string }) {
  const [armed, setArmed] = useState(false)
  return armed ? (
    <ActionForm action={deleteAreaAction} className="flex items-center gap-1" successToast={`Deleted “${name}”`}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton size="sm" variant="destructive" pendingText="Deleting…">
        Confirm delete
      </SubmitButton>
      <Button size="sm" variant="ghost" type="button" onClick={() => setArmed(false)}>
        Cancel
      </Button>
    </ActionForm>
  ) : (
    <Button size="icon-sm" variant="ghost" type="button" onClick={() => setArmed(true)} aria-label={`Delete ${name}`} className="text-muted-foreground hover:text-destructive">
      <Trash2 />
    </Button>
  )
}

export function EditAreaRow({ id, name, description, canEdit, canDelete, counts }: { id: string; name: string; description: string; canEdit: boolean; canDelete: boolean; counts: string }) {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <ActionForm action={updateAreaAction} className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3" successToast="Product area updated">
        <input type="hidden" name="id" value={id} />
        <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
          <Input name="name" defaultValue={name} required maxLength={120} aria-label="Area name" />
          <Input name="description" defaultValue={description} maxLength={2000} placeholder="Description" aria-label="Area description" />
        </div>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
            Cancel
          </Button>
          <SubmitButton size="sm">Save</SubmitButton>
        </div>
      </ActionForm>
    )
  }
  return (
    <div className="group flex items-center gap-3 rounded-lg px-3 py-2.5 transition hover:bg-accent/40">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-xs text-muted-foreground">{description || 'No description'}</p>
      </div>
      <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{counts}</span>
      {canEdit ? (
        <Button size="icon-sm" variant="ghost" type="button" onClick={() => setEditing(true)} aria-label={`Edit ${name}`} className="text-muted-foreground">
          <Pencil />
        </Button>
      ) : null}
      {canDelete ? <DeleteAreaButton id={id} name={name} /> : null}
    </div>
  )
}

export function DangerZone({ workspaceName, isOwner, onlyOwner }: { workspaceName: string; isOwner: boolean; onlyOwner: boolean }) {
  const [canDelete, setCanDelete] = useState(false)
  const [canLeave, setCanLeave] = useState(false)
  const [del, delAction, deleting] = useActionState<FormState, FormData>(deleteWorkspaceAction, {})
  const [leave, leaveAction, leaving] = useActionState<FormState, FormData>(leaveWorkspaceAction, {})
  const leaveBlocked = isOwner && onlyOwner
  return (
    <div className="flex flex-col divide-y">
      <form action={leaveAction} className="flex flex-col gap-3 pb-4">
        <div>
          <p className="text-sm font-medium">Leave workspace</p>
          <p className="text-xs text-muted-foreground">
            {leaveBlocked ? 'You are the only owner. Make another member an owner before you leave, or delete the workspace.' : <>You will lose access to <b className="text-foreground">{workspaceName}</b>. The decisions and notes you added stay with the team.</>}
          </p>
        </div>
        {leaveBlocked ? null : (
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex min-w-64 flex-1 flex-col gap-1.5">
              <label htmlFor="leave-confirm" className="text-xs font-medium">
                Type <ConfirmPhrase>{workspaceName}</ConfirmPhrase> to confirm
              </label>
              <TypeToConfirm id="leave-confirm" name="confirm" phrase={workspaceName} onMatch={setCanLeave} />
            </div>
            <Button type="submit" variant="outline" className="mt-[22px]" disabled={!canLeave || leaving}>
              {leaving ? <Loader2 className="animate-spin" /> : <LogOut />} Leave workspace
            </Button>
          </div>
        )}
        <FormMessage state={leave} />
      </form>
      {isOwner ? (
        <form action={delAction} className="flex flex-col gap-3 pt-4">
          <div>
            <p className="text-sm font-medium text-destructive">Delete workspace</p>
            <p className="text-xs text-muted-foreground">
              Permanently deletes <b className="text-foreground">{workspaceName}</b> and everything in it: decisions, assumptions, sources, experiments, learnings, briefs, connectors and history. Members lose access immediately. This cannot be undone.
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex min-w-64 flex-1 flex-col gap-1.5">
              <label htmlFor="delete-confirm" className="text-xs font-medium">
                Type <ConfirmPhrase>{workspaceName}</ConfirmPhrase> to confirm
              </label>
              <TypeToConfirm id="delete-confirm" name="confirm" phrase={workspaceName} onMatch={setCanDelete} />
            </div>
            <Button type="submit" variant={canDelete ? 'destructive' : 'outline'} className={cn('mt-[22px]', !canDelete && 'border-destructive/50 text-destructive disabled:opacity-100 dark:text-[oklch(0.8_0.12_25)]')} disabled={!canDelete || deleting}>
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete workspace
            </Button>
          </div>
          <FormMessage state={del} />
        </form>
      ) : null}
    </div>
  )
}

export function SignOutOthersButton() {
  const [state, action, pending] = useActionState<FormState, FormData>(() => signOutOtherSessionsAction(), {})
  return (
    <form action={action} className="flex items-center gap-3">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <LogOut />} Sign out other sessions
      </Button>
      {state.message ? <span className="text-xs text-success">{state.message}</span> : null}
    </form>
  )
}

const KEY_PROVIDERS = [
  { v: 'gemini', label: 'Google Gemini', model: 'gemini-flash-lite-latest', url: 'https://aistudio.google.com/apikey', placeholder: 'AIza… or AQ.…', note: 'Free tier available. Also powers semantic search.' },
  { v: 'openai', label: 'OpenAI', model: 'gpt-4o-mini', url: 'https://platform.openai.com/api-keys', placeholder: 'sk-…', note: 'Paid. Also powers semantic search.' },
  { v: 'anthropic', label: 'Anthropic Claude', model: 'claude-sonnet-4-5', url: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…', note: 'Paid. Search keeps the server default (no embeddings API).' },
] as const

/** Bring-your-own key. The key is write-only: after saving, only its last 4 characters are ever shown. */
export function AiKeyForm({ current }: { current: { provider: string; model: string; hint: string; verifiedAt: string | null; addedBy: string | null } | null }) {
  const [provider, setProvider] = useState<string>(current?.provider ?? 'gemini')
  const [editing, setEditing] = useState(!current)
  const [state, action, pending] = useActionState<FormState, FormData>(saveAiKeyAction, {})
  const [removed, remove, removing] = useActionState<FormState, FormData>(() => removeAiKeyAction(), {})
  const p = KEY_PROVIDERS.find((x) => x.v === provider) ?? KEY_PROVIDERS[0]
  if (current && !editing) {
    const label = KEY_PROVIDERS.find((x) => x.v === current.provider)?.label ?? current.provider
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-success/5 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-success/15 text-success">
              <KeyRound className="size-4" />
            </span>
            <div>
              <p className="text-sm font-medium">
                Using your {label} key <span className="font-mono text-muted-foreground">{current.hint}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                Model <span className="font-mono">{current.model}</span>
                {current.addedBy ? ` · added by ${current.addedBy}` : ''} · verified, encrypted at rest
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" type="button" onClick={() => setEditing(true)}>
              Replace key
            </Button>
            <form action={remove}>
              <Button size="sm" variant="ghost" type="submit" className="text-destructive" disabled={removing}>
                {removing ? <Loader2 className="animate-spin" /> : <Trash2 />} Remove
              </Button>
            </form>
          </div>
        </div>
        {removed.error ? <FormMessage state={removed} /> : null}
        {state.ok && state.message ? <p className="text-xs text-success">{state.message}</p> : null}
      </div>
    )
  }
  return (
    <form action={action} className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Use your own API key</p>
        {current ? (
          <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Provider">
        {KEY_PROVIDERS.map((x) => (
          <button
            key={x.v}
            type="button"
            role="radio"
            aria-checked={provider === x.v}
            onClick={() => setProvider(x.v)}
            className={`cursor-pointer rounded-lg border p-2.5 text-left text-xs transition ${provider === x.v ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'hover:border-primary/40'}`}
          >
            <span className="block text-sm font-medium">{x.label}</span>
            <span className="text-muted-foreground">{x.note}</span>
          </button>
        ))}
      </div>
      <input type="hidden" name="provider" value={provider} />
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <Field
          label="API key"
          hint={
            <>
              Get one at{' '}
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                {p.url.replace('https://', '')}
              </a>
              . Stored encrypted; never shown again.
            </>
          }
        >
          <Input key={provider} name="apiKey" type="password" placeholder={p.placeholder} autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label="Model" hint="Leave as is unless you need a specific model.">
          <Input key={`m-${provider}`} name="model" defaultValue={p.model} spellCheck={false} />
        </Field>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">We make one tiny test call to verify the key before saving.</p>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <KeyRound />} {pending ? 'Verifying…' : 'Verify & save'}
        </Button>
      </div>
      <FormMessage state={state} />
    </form>
  )
}

export function ShareTimelineButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" type="button" onClick={() => setOpen(true)}>
        Share the timeline
      </Button>
      {open ? <ShareDialog target="timeline" id={null} title="the project timeline" onClose={() => setOpen(false)} /> : null}
    </>
  )
}
