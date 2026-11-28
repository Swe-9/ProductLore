import { AvatarPicker } from '@/components/avatar-picker'
import Link from 'next/link'
import { AlertTriangle, Building2, Download, FileJson, FileSpreadsheet, FileText, History, KeyRound, Link2, Plug, Sparkles, Tags, UserRound, Users } from 'lucide-react'
import { AiKeyForm, ConnectorForm, DangerZone, EditAreaRow, ExternalAiToggle, ReindexButton, SignOutOthersButton } from './settings-client'
import { changePasswordAction, updateProfileAction, updateWorkspaceAction } from '@/app/actions/auth'
import { changeRoleAction, createAreaAction, deleteConnectorAction, inviteMemberAction, removeMemberAction, syncConnectorAction } from '@/app/actions/workspace'
import { SourceTypeBadge } from '@/components/claims'
import { ActionForm, SubmitButton } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/misc'
import { Avatar } from '@/components/ui/overlay'
import { FallbackProvider, configuredProviderName, providerLabel } from '@/lib/ai/llm'
import { embedderFor, externalAiAllowed, llmFor } from '@/lib/ai/policy'
import { getWorkspaceKeyInfo } from '@/lib/ai/workspace-keys'
import { PERSONAL_DEFAULT_MODEL, getPersonalKeyInfo } from '@/lib/ai/personal-keys'
import { PersonalKeyCard } from '@/components/personal-key'
import { isDemoExplorer } from '@/lib/auth/demo'
import { workerStatus } from '@/lib/jobs/heartbeat'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many, maybeOne, withOwner } from '@/lib/db'
import { describeDevice } from '@/lib/services/account-events'
import { listMembers } from '@/lib/queries'
import { listShareLinks } from '@/lib/services/shares'
import { revokeShareLinkAction } from '@/app/actions/workspace'
import { ShareTimelineButton } from './settings-client'
import { cn, formatDate, formatRelative } from '@/lib/utils'
import { cookies } from 'next/headers'
import { hashToken } from '@/lib/security/crypto'

export const metadata = { title: 'Settings' }

const TIMEZONES = ['Asia/Kolkata', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'UTC']

/** Everything that calls the language model or embeddings, and what happens without a key. */
const AI_USES: [string, string, string][] = [
  ['Ask why', 'Writes the cited answer from retrieved sources', 'Offline mode quotes the most relevant sentences verbatim, still cited'],
  ['Assumption watcher', 'Judges whether new evidence contradicts an assumption', 'Keyword and invalidation-signal matching (fewer, stricter flags)'],
  ['Retro drafts', 'Summarises predicted vs actual into a retro', 'Template retro built from the metrics and notes'],
  ['Context briefs', 'Writes the area history and open questions', 'Extractive brief: timeline plus quoted key points'],
  ['Quick log (D / Slack /decision)', 'Turns a pasted thread into decision fields', 'Rule-based field extraction from the text'],
  ['Suggest signals', 'Proposes invalidation signals for an assumption', 'Heuristic suggestions'],
  ['Semantic search', 'Embeddings for meaning-based retrieval', 'Local hashed embeddings plus full-text search'],
]

const SECTIONS = [
  { id: 'general', label: 'General', icon: Building2 },
  { id: 'members', label: 'Members', icon: Users },
  { id: 'areas', label: 'Product areas', icon: Tags },
  { id: 'ai', label: 'AI', icon: Sparkles },
  { id: 'connectors', label: 'Connectors', icon: Plug, admin: true },
  { id: 'account', label: 'Your account', icon: UserRound },
  { id: 'export', label: 'Export & sharing', icon: Download },
  { id: 'audit', label: 'Audit log', icon: History },
  { id: 'danger', label: 'Danger zone', icon: AlertTriangle },
] as const

function Section({ id, title, description, icon: Icon, children, tone }: { id: string; title: string; description?: React.ReactNode; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; tone?: 'danger' }) {
  return (
    <Card id={id} className={cn('scroll-mt-20', tone === 'danger' && 'border-destructive/40')}>
      <CardHeader className="border-b pb-4">
        <CardTitle className={cn('flex items-center gap-2 text-base', tone === 'danger' && 'text-destructive')}>
          <Icon className="size-4" /> {title}
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="pt-5">{children}</CardContent>
    </Card>
  )
}

export default async function SettingsPage() {
  const token = (await cookies()).get('productlore_session')?.value ?? ''
  const data = await tenantTx('viewer', async (c, ctx) => ({
    ws: (await maybeOne<{ id: string; name: string; slug: string; created_at: string; settings: Record<string, unknown> }>(c, `select id, name, slug, created_at::text, settings from workspaces where id = $1`, [ctx.workspace.id]))!,
    members: await listMembers(c),
    areas: await many<{ id: string; name: string; description: string; decisions: number; assumptions: number; experiments: number; is_sample: boolean }>(
      c,
      `select a.id, a.name, a.description, a.is_sample,
              (select count(*)::int from decisions d where d.area_id = a.id) as decisions,
              (select count(*)::int from assumptions s where s.area_id = a.id) as assumptions,
              (select count(*)::int from experiments e where e.area_id = a.id) as experiments
       from product_areas a order by a.name`,
    ),
    role: ctx.role,
    user: ctx.user,
    connectors: hasRole(ctx.role, 'admin')
      ? await many<{ id: string; kind: string; name: string; status: string; last_synced_at: string | null; last_error: string | null; demo: boolean }>(
          c,
          `select id, kind, name, status, last_synced_at::text, last_error, coalesce((config->>'demo')::boolean, false) as demo from connectors order by created_at`,
        )
      : [],
    invites: hasRole(ctx.role, 'admin')
      ? await many<{ id: string; email: string; role: string; expires_at: string; accepted_at: string | null }>(c, `select id, email, role, expires_at::text, accepted_at::text from invitations order by created_at desc limit 20`)
      : [],
    ai: await (async () => {
      const allowed = await externalAiAllowed(c, ctx.workspace.id)
      const llm = await llmFor(c, ctx.workspace.id, ctx.user.id)
      const emb = await embedderFor(c, ctx.workspace.id, ctx.user.id)
      return { llm: providerLabel(llm), embedder: `${emb.name}:${emb.model}`, configured: configuredProviderName(), externalAllowed: allowed, degraded: llm instanceof FallbackProvider ? llm.status().degraded : false }
    })(),
    audit: await many<{ id: number; action: string; entity: string; created_at: string; actor: string | null }>(
      c,
      `select a.id, a.action, a.entity, a.created_at::text, u.name as actor from audit_events a left join users u on u.id = a.actor_id order by a.created_at desc limit 30`,
    ),
    counts: (await maybeOne<{ decisions: number; assumptions: number; documents: number; members: number }>(
      c,
      `select (select count(*)::int from decisions) as decisions, (select count(*)::int from assumptions) as assumptions, (select count(*)::int from documents) as documents, (select count(*)::int from memberships) as members`,
    ))!,
    owners: (await maybeOne<{ n: number }>(c, `select count(*)::int as n from memberships where role = 'owner'`))!.n,
    shares: await listShareLinks(c),
  }))
  const key = await getWorkspaceKeyInfo(data.ws.id)
  const personal = await getPersonalKeyInfo(data.user.id)
  const worker = hasRole(data.role, 'admin') ? await workerStatus() : null
  // Workspaces this user has deleted (kept outside the deleted workspace, so it survives the deletion).
  const deletions = await withOwner((c) =>
    many<{ id: number; name: string; deleted_by_email: string | null; member_count: number; decision_count: number; deleted_at: string }>(
      c,
      `select id, name, deleted_by_email, member_count, decision_count, deleted_at::text from workspace_deletions
       where deleted_by = $1 or workspace_id in (select workspace_id from memberships where user_id = $1)
       order by deleted_at desc limit 20`,
      [data.user.id],
    ),
  )
  const sessions = await withOwner((c) =>
    many<{ token_hash: string; created_at: string; last_seen_at: string; user_agent: string | null }>(c, `select token_hash, created_at::text, last_seen_at::text, user_agent from sessions where user_id = $1 and expires_at > now() order by last_seen_at desc limit 10`, [data.user.id]),
  )
  const currentHash = token ? hashToken(token) : ''
  const s = data.ws.settings as { description?: string; product?: string; website?: string; timezone?: string; assumptionHalfLifeDays?: number; reviewCadenceDays?: number }
  const isAdmin = hasRole(data.role, 'admin')
  const isEditor = hasRole(data.role, 'editor')
  const isOwner = data.role === 'owner'
  const nav = SECTIONS.filter((x) => !('admin' in x) || isAdmin)

  return (
    <>
      <PageHeader icon={Building2} title="Settings" description={<>Manage <b className="font-medium text-foreground">{data.ws.name}</b> and your account. You are {data.role === 'admin' || data.role === 'owner' ? 'an' : 'a'} <b className="font-medium capitalize text-foreground">{data.role}</b> here.</>} />
      <div className="grid gap-8 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="hidden lg:block">
          <ul className="sticky top-20 flex flex-col gap-0.5">
            {nav.map((x) => (
              <li key={x.id}>
                <a href={`#${x.id}`} className={cn('flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-muted-foreground transition hover:bg-accent hover:text-foreground', x.id === 'danger' && 'hover:text-destructive')}>
                  <x.icon className="size-4" /> {x.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-6">
          {/* General */}
          <Section id="general" icon={Building2} title="General" description="Workspace details shown to members, and how the assumption watcher behaves.">
            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ['Decisions', data.counts.decisions],
                ['Assumptions', data.counts.assumptions],
                ['Sources', data.counts.documents],
                ['Members', data.counts.members],
              ].map(([l, v]) => (
                <div key={l} className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <p className="text-[11px] text-muted-foreground">{l}</p>
                  <p className="text-lg font-semibold tabular-nums">{v}</p>
                </div>
              ))}
            </div>
            <ActionForm action={updateWorkspaceAction} className="grid gap-4 md:grid-cols-2">
              <Field label="Workspace name">
                <Input name="name" defaultValue={data.ws.name} required minLength={2} maxLength={120} disabled={!isAdmin} />
              </Field>
              <Field label="Product or team" hint="e.g. Checkout team, Mobile app">
                <Input name="product" defaultValue={s.product ?? ''} maxLength={120} disabled={!isAdmin} />
              </Field>
              <Field label="Description" className="md:col-span-2" hint="What this workspace is for. Shown in the workspace switcher and to new members.">
                <Textarea name="description" defaultValue={s.description ?? ''} maxLength={500} rows={2} disabled={!isAdmin} />
              </Field>
              <Field label="Product website">
                <Input name="website" type="url" defaultValue={s.website ?? ''} placeholder="https://" maxLength={200} disabled={!isAdmin} />
              </Field>
              <Field label="Time zone">
                <Select name="timezone" defaultValue={s.timezone ?? 'Asia/Kolkata'} disabled={!isAdmin}>
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz.replace('_', ' ')}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Confidence half-life (days)" hint="How fast assumption confidence decays without re-validation.">
                <Input name="halfLifeDays" type="number" min={7} max={730} defaultValue={s.assumptionHalfLifeDays ?? 90} disabled={!isAdmin} />
              </Field>
              <Field label="Default review cadence (days)" hint="Suggested review date for new assumptions.">
                <Input name="reviewCadenceDays" type="number" min={7} max={365} defaultValue={s.reviewCadenceDays ?? 90} disabled={!isAdmin} />
              </Field>
              <div className="flex items-center justify-between gap-3 border-t pt-4 md:col-span-2">
                <p className="text-xs text-muted-foreground">
                  URL slug <span className="font-mono text-foreground">{data.ws.slug}</span> · created {formatDate(data.ws.created_at)}
                </p>
                {isAdmin ? <SubmitButton>Save changes</SubmitButton> : <Badge variant="muted">Only admins can edit</Badge>}
              </div>
            </ActionForm>
          </Section>

          {/* Members */}
          <Section id="members" icon={Users} title="Members" description="Owners and admins manage members · editors write · viewers read and ask.">
            <div className="flex flex-col divide-y">
              {data.members.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={m.name} userId={m.id} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {m.name} {m.id === data.user.id ? <span className="text-xs font-normal text-muted-foreground">(you)</span> : null}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{m.email}</p>
                    </div>
                  </div>
                  {isAdmin && m.id !== data.user.id ? (
                    <div className="flex items-center gap-1">
                      <form action={changeRoleAction} className="flex gap-1">
                        <input type="hidden" name="userId" value={m.id} />
                        <Select name="role" defaultValue={m.role} className="h-8 w-28 text-xs" aria-label={`Role for ${m.name}`}>
                          {isOwner ? <option value="owner">Owner</option> : null}
                          <option value="admin">Admin</option>
                          <option value="editor">Editor</option>
                          <option value="viewer">Viewer</option>
                        </Select>
                        <Button size="sm" variant="outline" type="submit">
                          Update
                        </Button>
                      </form>
                      <form action={removeMemberAction}>
                        <input type="hidden" name="userId" value={m.id} />
                        <Button size="sm" variant="ghost" className="text-destructive" type="submit">
                          Remove
                        </Button>
                      </form>
                    </div>
                  ) : (
                    <Badge variant={m.role === 'owner' ? 'brand' : 'muted'} className="capitalize">
                      {m.role}
                    </Badge>
                  )}
                </div>
              ))}
            </div>
            {isAdmin ? (
              <ActionForm action={inviteMemberAction} className="mt-4 flex flex-col gap-2 rounded-lg border bg-muted/20 p-4">
                <p className="text-sm font-medium">Invite a teammate</p>
                <div className="flex flex-wrap gap-2">
                  <Input name="email" type="email" placeholder="name@company.com" required className="min-w-56 flex-1" />
                  <Select name="role" defaultValue="editor" className="w-32" aria-label="Role">
                    <option value="admin">Admin</option>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </Select>
                  <SubmitButton>Send invite</SubmitButton>
                </div>
                {data.invites.length > 0 ? (
                  <div className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                    {data.invites.map((i) => (
                      <p key={i.id} className="flex items-center gap-2">
                        <span className="font-medium text-foreground">{i.email}</span> <span className="capitalize">{i.role}</span>
                        <Badge variant={i.accepted_at ? 'success' : new Date(i.expires_at) < new Date() ? 'muted' : 'info'} className="px-1.5 py-0 text-[10px]">
                          {i.accepted_at ? 'accepted' : new Date(i.expires_at) < new Date() ? 'expired' : 'pending'}
                        </Badge>
                      </p>
                    ))}
                  </div>
                ) : null}
              </ActionForm>
            ) : null}
          </Section>

          {/* Product areas */}
          <Section id="areas" icon={Tags} title="Product areas" description="Group decisions, assumptions, experiments and sources. Deleting an area keeps its records (they become unassigned).">
            <div className="flex flex-col gap-0.5">
              {data.areas.map((a) => (
                <EditAreaRow
                  key={a.id}
                  id={a.id}
                  name={a.name}
                  description={a.description}
                  canEdit={isEditor}
                  canDelete={isAdmin}
                  counts={`${a.decisions} decisions · ${a.assumptions} assumptions · ${a.experiments} experiments`}
                />
              ))}
            </div>
            {isEditor ? (
              <ActionForm action={createAreaAction} className="mt-4 grid gap-2 border-t pt-4 sm:grid-cols-[1fr_2fr_auto]" resetOnSuccess>
                <Input name="name" required maxLength={120} placeholder="New area, e.g. Integrations" aria-label="New area name" />
                <Input name="description" placeholder="Description (optional)" maxLength={2000} aria-label="New area description" />
                <SubmitButton variant="outline">Add area</SubmitButton>
              </ActionForm>
            ) : null}
          </Section>

          {/* AI */}
          <Section id="ai" icon={Sparkles} title="AI" description="Which model answers questions and drafts, and whose API key pays for it.">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-[11px] text-muted-foreground">Answers and drafts</p>
                <p className="truncate font-mono text-sm">{data.ai.llm}</p>
                {data.ai.degraded ? (
                  <Badge variant="warning" className="mt-1">
                    temporarily on offline fallback
                  </Badge>
                ) : null}
              </div>
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-[11px] text-muted-foreground">Search embeddings</p>
                <p className="truncate font-mono text-sm">{data.ai.embedder}</p>
              </div>
              <div className="rounded-lg border px-3 py-2.5">
                <p className="text-[11px] text-muted-foreground">Key used for your requests</p>
                <p className="text-sm font-medium">{!data.ai.externalAllowed ? 'None (offline)' : personal ? 'Your personal key' : key ? 'This workspace’s own key' : data.ai.configured === 'local' ? 'None (offline)' : 'Server default (shared)'}</p>
                {data.ai.externalAllowed && !personal ? (
                  <Link href="#personal-ai" className="text-[11px] text-primary hover:underline">
                    Add your own Gemini key
                  </Link>
                ) : null}
              </div>
            </div>

            <div className="mt-5">
              {isAdmin ? (
                <AiKeyForm current={key ? { provider: key.provider, model: key.model, hint: key.hint, verifiedAt: key.verifiedAt, addedBy: key.addedBy } : null} />
              ) : (
                <p className="text-sm text-muted-foreground">{key ? `This workspace uses its own ${key.provider} key (${key.hint}).` : 'This workspace uses the server default AI.'} Only admins can change the key.</p>
              )}
            </div>

            {data.ai.configured !== 'local' || key ? (
              <div className="mt-4 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                <p className="mb-2">
                  <span className="font-medium text-foreground">Data notice:</span> with external AI on, questions and retrieved source excerpts are sent to the AI provider. Free tiers may use that content to improve their products. Use a paid key, or turn external AI off, for confidential data.
                </p>
                {isAdmin ? <ExternalAiToggle enabled={data.ai.externalAllowed} /> : <p>External AI is {data.ai.externalAllowed ? 'on' : 'off'} for this workspace.</p>}
              </div>
            ) : null}

            <div className="mt-5">
              <p className="mb-2 text-sm font-medium">What uses AI</p>
              <div className="overflow-hidden rounded-lg border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Feature</th>
                      <th className="px-3 py-2 font-medium">What the AI does</th>
                      <th className="px-3 py-2 font-medium">Without an AI key</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {AI_USES.map(([f, what, without]) => (
                      <tr key={f}>
                        <td className="px-3 py-2 font-medium">{f}</td>
                        <td className="px-3 py-2 text-muted-foreground">{what}</td>
                        <td className="px-3 py-2 text-muted-foreground">{without}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Never AI: decisions, assumptions, experiments and sources you enter; confidence decay and review-date alerts; prompt-injection screening; citation checks; publishing (always a human); permissions and tenant isolation.
              </p>
            </div>
            {worker ? (
              <div className={`mt-5 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-xs ${worker.running ? 'border-success/40 bg-success/5' : 'border-warning/50 bg-warning/10'}`}>
                <span className={`size-2 rounded-full ${worker.running ? 'bg-success' : 'bg-warning'}`} />
                <span className="font-medium text-foreground">Background jobs: {worker.serverless ? (worker.running ? 'processed after each request' : `${worker.stuckJobs} waiting`) : worker.running ? `worker running (${worker.workers})` : 'worker not running'}</span>
                <span className="text-muted-foreground">
                  {worker.running ? `${worker.queued} job${worker.queued === 1 ? '' : 's'} queued` : 'Uploads are not indexed and AI drafts are paused until it runs (npm run worker).'}
                  {worker.lastBeatAt ? ` · last seen ${formatRelative(worker.lastBeatAt)}` : ''}
                </span>
              </div>
            ) : null}
            {isAdmin ? <ReindexButton /> : null}
          </Section>

          {/* Connectors */}
          {isAdmin ? (
            <Section
              id="connectors"
              icon={Plug}
              title="Connectors"
              description={
                <>
                  Slack and Google Drive connect with one click in{' '}
                  <Link href="/sources/connect" className="text-primary hover:underline">
                    Sources → Connect
                  </Link>
                  . Add Jira (or manual credentials) here. Credentials are encrypted at rest.
                </>
              }
            >
              <div className="grid gap-6 xl:grid-cols-2">
                <div className="flex flex-col gap-2">
                  {data.connectors.length === 0 ? <p className="text-sm text-muted-foreground">No connectors yet.</p> : null}
                  {data.connectors.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                      <Link href={`/sources/connectors/${c.id}`} className="min-w-0 hover:text-primary">
                        <div className="flex items-center gap-2">
                          <SourceTypeBadge type={c.kind} />
                          <span className="truncate font-medium">{c.name}</span>
                          {c.demo ? (
                            <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                              demo
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{c.status === 'error' ? <span className="text-destructive">Error: {c.last_error}</span> : c.last_synced_at ? `Synced ${formatRelative(c.last_synced_at)}` : 'Never synced'}</p>
                      </Link>
                      <div className="flex gap-1">
                        <form action={syncConnectorAction}>
                          <input type="hidden" name="id" value={c.id} />
                          <Button size="sm" variant="outline" type="submit">
                            Sync
                          </Button>
                        </form>
                        <form action={deleteConnectorAction}>
                          <input type="hidden" name="id" value={c.id} />
                          <Button size="sm" variant="ghost" className="text-destructive" type="submit">
                            Delete
                          </Button>
                        </form>
                      </div>
                    </div>
                  ))}
                </div>
                <ConnectorForm areas={data.areas.map((a) => ({ id: a.id, name: a.name }))} />
              </div>
            </Section>
          ) : null}

          {/* Account */}
          <Section id="account" icon={UserRound} title="Your account" description="These settings apply to you in every workspace.">
            <div className="grid gap-6 xl:grid-cols-2">
              <ActionForm action={updateProfileAction} className="flex flex-col gap-4">
                <AvatarPicker name={data.user.name} src={data.user.avatarUrl} userId={data.user.id} />
                <Field label="Display name">
                  <Input name="name" defaultValue={data.user.name} required maxLength={120} />
                </Field>
                <Field label="Email" hint="Contact an owner to change the sign-in email.">
                  <Input value={data.user.email} disabled readOnly />
                </Field>
                <div>
                  <SubmitButton variant="outline">Save profile</SubmitButton>
                </div>
              </ActionForm>
              <ActionForm action={changePasswordAction} className="flex flex-col gap-4" resetOnSuccess>
                <p className="flex items-center gap-2 text-sm font-medium">
                  <KeyRound className="size-4" /> Change password
                </p>
                <Field label="Current password">
                  <Input name="currentPassword" type="password" autoComplete="current-password" required />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="New password" hint="At least 10 characters, with a number or symbol.">
                    <Input name="newPassword" type="password" autoComplete="new-password" minLength={10} required />
                  </Field>
                  <Field label="Confirm new password">
                    <Input name="confirmPassword" type="password" autoComplete="new-password" minLength={10} required />
                  </Field>
                </div>
                <div>
                  <SubmitButton variant="outline">Update password</SubmitButton>
                </div>
              </ActionForm>
            </div>
            <div id="personal-ai" className="mt-6 scroll-mt-24 border-t pt-5">
              <PersonalKeyCard
                current={personal ? { model: personal.model, hint: personal.hint, verifiedAt: personal.verifiedAt, lastUsedAt: personal.lastUsedAt, lastError: personal.lastError } : null}
                defaultModel={PERSONAL_DEFAULT_MODEL}
                blocked={isDemoExplorer(data.user.email) ? 'Adding a personal key is turned off for the shared demo account. Create your own account to use your own Gemini key.' : undefined}
              />
            </div>
            <div className="mt-6 border-t pt-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">Active sessions</p>
                  <p className="text-xs text-muted-foreground">You get a notification every time someone signs in to your account.</p>
                </div>
                <SignOutOthersButton />
              </div>
              <div className="flex flex-col divide-y rounded-lg border">
                {sessions.map((x) => (
                  <div key={x.token_hash} className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    <span>
                      {describeDevice(x.user_agent)}
                      {x.token_hash === currentHash ? (
                        <Badge variant="success" className="ml-2 px-1.5 py-0 text-[10px]">
                          this device
                        </Badge>
                      ) : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      signed in {formatRelative(x.created_at)} · active {formatRelative(x.last_seen_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </Section>

          {/* Export & sharing */}
          <Section id="export" icon={Download} title="Export &amp; sharing" description="Your data is yours: download it any time, or share a single record with people outside the workspace.">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {[
                ['Decision log (PDF)', 'Print-ready, with options, rationale and assumptions', '/api/export?format=html&what=decisions', FileText, true],
                ['Decision log (Markdown)', 'For a wiki or Git repo', '/api/export?format=md&what=decisions', FileText, false],
                ['Decisions (CSV)', 'Spreadsheet of every decision', '/api/export?format=csv&what=decisions', FileSpreadsheet, false],
                ['Assumptions (CSV)', 'Confidence, review dates and open flags', '/api/export?format=csv&what=assumptions', FileSpreadsheet, false],
                ['Experiments (CSV)', 'With predicted vs actual metrics', '/api/export?format=csv&what=experiments', FileSpreadsheet, false],
                ['Tasks (CSV)', 'Status, priority, assignee and the decision behind each', '/api/export?format=csv&what=tasks', FileSpreadsheet, false],
                ['Sources (CSV)', 'Every ingested document', '/api/export?format=csv&what=sources', FileSpreadsheet, false],
                ['Full backup (JSON)', 'Everything in this workspace, machine-readable', '/api/export?format=json&what=workspace', FileJson, false],
              ].map(([title, sub, href, Icon, newTab]) => {
                const I = Icon as React.ComponentType<{ className?: string }>
                return (
                  <a key={title as string} href={href as string} target={newTab ? '_blank' : undefined} rel="noopener" className="flex items-start gap-3 rounded-lg border p-3 transition hover:border-primary/40 hover:bg-accent/30">
                    <I className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      <span className="block text-sm font-medium">{title as string}</span>
                      <span className="block text-xs text-muted-foreground">{sub as string}</span>
                    </span>
                  </a>
                )
              })}
            </div>
            <div className="mt-6 border-t pt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <Link2 className="size-4" /> Shared links
                  </p>
                  <p className="text-xs text-muted-foreground">Read-only links to one decision, assumption, brief, learning or the timeline. Create them from any of those pages.</p>
                </div>
                {isEditor ? <ShareTimelineButton /> : null}
              </div>
              {data.shares.length === 0 ? (
                <p className="text-xs text-muted-foreground">No links shared yet.</p>
              ) : (
                <div className="flex flex-col divide-y rounded-lg border text-xs">
                  {data.shares.map((l) => {
                    const dead = Boolean(l.revoked_at) || Boolean(l.expires_at && new Date(l.expires_at) < new Date())
                    return (
                      <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className={dead ? 'text-muted-foreground line-through' : ''}>
                          <b className="font-medium capitalize">{l.target}</b> · {l.title}
                        </span>
                        <span className="flex items-center gap-3 text-muted-foreground">
                          {l.views} view{l.views === 1 ? '' : 's'}
                          {l.revoked_at ? ' · revoked' : l.expires_at ? ` · expires ${formatDate(l.expires_at)}` : ' · no expiry'}
                          {!dead && isEditor ? (
                            <form action={revokeShareLinkAction}>
                              <input type="hidden" name="id" value={l.id} />
                              <Button size="sm" variant="ghost" type="submit" className="h-7 text-destructive">
                                Revoke
                              </Button>
                            </form>
                          ) : null}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </Section>

          {/* Audit */}
          <Section
            id="audit"
            icon={History}
            title="Audit log"
            description={
              <>
                The latest changes in this workspace.{' '}
                <Link href="/activity" className="text-primary hover:underline">
                  See the full activity feed
                </Link>
                .
              </>
            }
          >
            <div className="flex flex-col divide-y text-xs">
              {data.audit.map((a) => (
                <p key={a.id} className="flex justify-between gap-2 py-1.5">
                  <span>
                    <span className="font-medium">{a.actor ?? 'Productlore'}</span> <span className="font-mono text-muted-foreground">{a.action}</span>
                  </span>
                  <span className="text-muted-foreground">{formatRelative(a.created_at)}</span>
                </p>
              ))}
            </div>
          </Section>

          {/* Danger */}
          <Section id="danger" icon={AlertTriangle} title="Danger zone" tone="danger" description="Irreversible actions for this workspace.">
            <DangerZone workspaceName={data.ws.name} isOwner={isOwner} onlyOwner={data.owners < 2} />
            <div className="mt-5 border-t pt-4">
              <p className="text-sm font-medium">Deleted workspaces log</p>
              <p className="mb-2 text-xs text-muted-foreground">Workspaces you deleted. Kept permanently, even after the workspace itself is gone. Deletions inside this workspace are listed in <Link href="/activity" className="text-primary hover:underline">Activity</Link>.</p>
              {deletions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No workspaces deleted yet.</p>
              ) : (
                <div className="flex flex-col divide-y rounded-lg border text-xs">
                  {deletions.map((d) => (
                    <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span>
                        <b className="font-medium">{d.name}</b> <span className="text-muted-foreground">· {d.member_count} member{d.member_count === 1 ? '' : 's'}, {d.decision_count} decision{d.decision_count === 1 ? '' : 's'}</span>
                      </span>
                      <span className="text-muted-foreground">
                        deleted by {d.deleted_by_email ?? 'unknown'} · {formatRelative(d.deleted_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Section>
        </div>
      </div>
    </>
  )
}
