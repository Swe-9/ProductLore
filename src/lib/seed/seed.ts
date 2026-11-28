import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { env } from '@/lib/env'
import { many, maybeOne, withOwner, withTenant, withWorker } from '@/lib/db'
import { drainQueue } from '@/lib/jobs/runner'
import { runAssumptionWatch } from '@/lib/services/assumptions'
import { draftBrief, draftRetro } from '@/lib/services/drafts'
import { answerQuestion } from '@/lib/services/qa'
import { requestBriefDraft, resolveFlag, reviewBrief, reviewLearning } from '@/lib/services/records'
import { agentUsers } from './agent-data'
import { billingUsers } from './billing-data'
import { DEMO_PASSWORD, demoExplorer, demoUsers, otherTenantUser } from './demo-data'
import { type LoadedPack, PACKS, type Pack, ingestPackDoc, writePack } from './packs'
import { pmUsers } from './pm-data'
import { DEMO_PLANNING, DEMO_WORK } from './work-data'
import { DEMO_AVATARS, DEMO_CONTEXT } from './context-data'
import { addHistory } from './history'
import { addComment } from '@/lib/services/comments'
import { saveTask, setBlockedBy } from '@/lib/services/tasks'
import { endMeeting, startMeeting } from '@/lib/services/meetings'

type Role = 'owner' | 'admin' | 'editor' | 'viewer'
interface DemoUser {
  key: string
  name: string
  email: string
  role: Role
}

interface DemoWorkspace {
  key: Pack['key']
  name: string
  users: DemoUser[]
  /** Members borrowed from another demo workspace (shows the workspace switcher). */
  guests: { key: string; role: Exclude<Role, 'owner'> }[]
  /** Questions asked during seeding, so Ask history and the dashboard are not empty. */
  questions: { by: string; q: string }[]
  /** Assumption whose contradiction flag the owner confirms (-> "invalidated"). */
  invalidate?: string
  /** Demo connectors shown as synced (no credentials, so the worker never calls a real API). */
  connectors: { kind: 'slack' | 'gdrive' | 'jira'; name: string; config: Record<string, unknown> }[]
}

export const DEMO_WORKSPACES: DemoWorkspace[] = [
  {
    key: 'saas',
    name: 'Analytics SaaS (Demo)',
    users: demoUsers,
    guests: [],
    questions: [
      { by: 'olivia', q: 'Why did we ship SAML SSO before the SOC 2 audit?' },
      { by: 'jake', q: 'Why did we replace the setup wizard with a checklist?' },
      { by: 'olivia', q: 'Why did we drop the free plan?' },
    ],
    invalidate: 'Missing SSO is the main blocker in enterprise deals.',
    connectors: [
      { kind: 'slack', name: 'Slack - Analytics Team', config: { channelIds: ['C0PRICING', 'C0GROWTH', 'C0ENTERPRISE'], channelNames: { C0PRICING: 'pricing-council', C0GROWTH: 'growth', C0ENTERPRISE: 'enterprise-deals' }, demo: true } },
      { kind: 'gdrive', name: 'Google Drive - Product Docs', config: { folderIds: ['demo-product'], folderNames: { 'demo-product': 'Product / Research & Readouts' }, demo: true } },
      { kind: 'jira', name: 'Jira - BILL, ONB, ENT, MOB', config: { baseUrl: 'https://analytics-team.atlassian.net', jql: 'project in (BILL, ONB, ENT, MOB) and labels = decision', demo: true } },
    ],
  },
  {
    key: 'ai-agent',
    name: 'Support AI Agent (Demo)',
    users: agentUsers,
    guests: [{ key: 'emily', role: 'viewer' }],
    questions: [
      { by: 'ashley', q: 'Why did we use retrieval-augmented generation instead of fine-tuning?' },
      { by: 'emily', q: 'Why do we hand off to a human below 0.6 confidence?' },
    ],
    invalidate: 'Help-center articles are accurate and current enough to ground answers.',
    connectors: [
      { kind: 'slack', name: 'Slack - Support AI Team', config: { channelIds: ['C0AGENT', 'C0AGENTOPS'], channelNames: { C0AGENT: 'agent-core', C0AGENTOPS: 'agent-ops' }, demo: true } },
      { kind: 'gdrive', name: 'Google Drive - Agent RFCs & Evals', config: { folderIds: ['demo-agent'], folderNames: { 'demo-agent': 'Support Agent / RFCs & Evals' }, demo: true } },
      { kind: 'jira', name: 'Jira - AGENT', config: { baseUrl: 'https://supportai-team.atlassian.net', jql: 'project = AGENT', demo: true } },
    ],
  },
  {
    key: 'pm-saas',
    name: 'Project Management SaaS (Demo)',
    users: pmUsers,
    guests: [{ key: 'emily', role: 'editor' }],
    questions: [
      { by: 'brandon', q: 'Why did we shorten the free trial to 14 days?' },
      { by: 'natalie', q: 'Why did we build co-editing with CRDTs?' },
      { by: 'brandon', q: 'Why did we end the referral program?' },
    ],
    invalidate: 'A dedicated search cluster keeps p95 search latency under 300 ms for every workspace.',
    connectors: [
      { kind: 'slack', name: 'Slack - Projects Team', config: { channelIds: ['C0GROWTH', 'C0COLLAB', 'C0INTEGRATIONS'], channelNames: { C0GROWTH: 'growth', C0COLLAB: 'collab-squad', C0INTEGRATIONS: 'integrations' }, demo: true } },
      { kind: 'gdrive', name: 'Google Drive - PRDs & Readouts', config: { folderIds: ['demo-pm'], folderNames: { 'demo-pm': 'Product / PRDs & Readouts' }, demo: true } },
      { kind: 'jira', name: 'Jira - GROW, PERF', config: { baseUrl: 'https://projects-team.atlassian.net', jql: 'project in (GROW, PERF)', demo: true } },
    ],
  },
  {
    key: 'billing',
    name: 'Payments & Billing SaaS (Demo)',
    users: billingUsers,
    guests: [{ key: 'emily', role: 'viewer' }],
    questions: [
      { by: 'amanda', q: 'Why did we buy a tax API instead of building one?' },
      { by: 'justin', q: 'Why did we switch to smart retries?' },
      { by: 'amanda', q: 'Why did we stop supporting checks?' },
    ],
    invalidate: 'Smart retries recover more failed payments without hurting card approval rates.',
    connectors: [
      { kind: 'slack', name: 'Slack - Billing Team', config: { channelIds: ['C0CHECKOUT', 'C0RECOVERY', 'C0COMPLIANCE', 'C0FINOPS'], channelNames: { C0CHECKOUT: 'checkout', C0RECOVERY: 'revenue-recovery', C0COMPLIANCE: 'compliance', C0FINOPS: 'finance-ops' }, demo: true } },
      { kind: 'gdrive', name: 'Google Drive - Billing Docs', config: { folderIds: ['demo-billing'], folderNames: { 'demo-billing': 'Billing / Analyses & RFCs' }, demo: true } },
      { kind: 'jira', name: 'Jira - PAY', config: { baseUrl: 'https://billing-team.atlassian.net', jql: 'project = PAY', demo: true } },
    ],
  },
]

/** Accounts and workspaces from earlier versions of the demo. Removed on the next seed. */
const LEGACY_EMAILS = ['maya@acme.example', 'raj@acme.example', 'sofia@acme.example', 'gus@globex.example', 'arjun@atlas.example', 'dev@atlas.example']
const LEGACY_WORKSPACES = ['Acme Analytics - SaaS (Demo)', 'Acme Analytics (Demo)', 'Atlas AI Agent (Demo)', 'Globex (isolated tenant)']

export interface SeedResult {
  workspaces: Record<Pack['key'], string>
  sandboxWorkspaceId: string
  users: Record<string, string>
  packs: Partial<Record<Pack['key'], LoadedPack>>
}

/**
 * Seeds the demo tenants through the same RLS-scoped service layer the app
 * uses and runs the background jobs inline:
 *   - "Analytics SaaS (Demo)"           Emily owner, Jake editor, Olivia viewer
 *   - "Support AI Agent (Demo)"         Ryan owner, Ashley editor, Emily viewer
 *   - "Project Management SaaS (Demo)"  Chris owner, Natalie editor, Brandon viewer, Emily editor
 *   - "Payments & Billing SaaS (Demo)"  Kimberly owner, Justin editor, Amanda viewer, Emily viewer
 *   - "Sandbox (empty workspace)"       Sam owner, empty (onboarding + isolation)
 * Idempotent per workspace: existing demo workspaces are left as they are and
 * missing ones are created. Never touches non-demo workspaces or accounts.
 */
export async function seedDemo(log: (m: string) => void = console.log): Promise<SeedResult> {
  await removeLegacyDemo(log)
  const users: Record<string, string> = {}
  const allUsers = [...demoUsers, ...agentUsers, ...pmUsers, ...billingUsers, { key: 'sam', name: otherTenantUser.name, email: otherTenantUser.email, role: 'owner' as const }]

  const plan = await withOwner(async (c) => {
    for (const u of allUsers) {
      const existing = await maybeOne<{ id: string }>(c, `select id from users where email = $1`, [u.email])
      users[u.key] = existing?.id ?? (await createUser(c, { name: u.name, email: u.email, password: DEMO_PASSWORD }))
    }
    const ownedWorkspace = (owner: string, name: string) =>
      maybeOne<{ id: string }>(c, `select w.id from workspaces w join memberships m on m.workspace_id = w.id and m.role = 'owner' where m.user_id = $1 and w.name = $2`, [owner, name])

    const todo: { ws: DemoWorkspace; id: string }[] = []
    const ids = {} as Record<Pack['key'], string>
    for (const ws of DEMO_WORKSPACES) {
      const owner = users[ws.users.find((u) => u.role === 'owner')!.key]!
      const found = await ownedWorkspace(owner, ws.name)
      if (found) {
        ids[ws.key] = found.id
        continue
      }
      const created = await createWorkspace(c, owner, ws.name)
      for (const m of [...ws.users.filter((u) => u.role !== 'owner'), ...ws.guests]) {
        await c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, $3) on conflict do nothing`, [created.id, users[m.key], m.role])
      }
      await c.query(`update workspaces set settings = settings || $2 where id = $1`, [created.id, { assumptionHalfLifeDays: 90 }])
      ids[ws.key] = created.id
      todo.push({ ws, id: created.id })
    }
    const sandbox = (await ownedWorkspace(users.sam!, otherTenantUser.workspace))?.id ?? (await createWorkspace(c, users.sam!, otherTenantUser.workspace)).id
    return { ids, todo, sandbox }
  })

  const packs: SeedResult['packs'] = {}
  for (const { ws, id } of plan.todo) {
    const owner = users[ws.users.find((u) => u.role === 'owner')!.key]!
    const editor = users[ws.users.find((u) => u.role === 'editor')!.key]!
    const people = Object.fromEntries(ws.users.map((u) => [u.key, users[u.key]!]))
    packs[ws.key] = await seedPack(PACKS[ws.key], id, { owner, reviewer: editor }, people, log)
    await finishStory(ws, id, owner, editor, users, log)
    await addPipeline(ws, id, packs[ws.key]!)
    await addWork(ws.key, id, log)
    await addPlanning(ws.key, id, log)
    await addContext(ws.key, id, log)
    log(`[seed] ${ws.name} ready`)
  }
  if (plan.todo.length === 0) log('[seed] demo workspaces already exist (run npm run db:reset to start over)')
  await addPlatformOwners([...Object.values(plan.ids), plan.sandbox], log)
  await addDemoExplorer(Object.values(plan.ids), log)
  for (const ws of DEMO_WORKSPACES) if (plan.ids[ws.key]) {
    await addWork(ws.key, plan.ids[ws.key], log)
    await addPlanning(ws.key, plan.ids[ws.key], log)
    await addContext(ws.key, plan.ids[ws.key], log)
  }
  return { workspaces: plan.ids, sandboxWorkspaceId: plan.sandbox, users, packs }
}

async function seedPack(pack: Pack, workspaceId: string, who: { owner: string; reviewer: string }, people: Record<string, string>, log: (m: string) => void): Promise<LoadedPack> {
  const actor = { workspaceId, userId: who.owner }
  const loaded = await withTenant(actor, (c) => writePack(c, actor, pack, { people, includeLate: false }))
  log(`[seed] ${pack.name}: records created; indexing`)
  await drainQueue({ waitForDelayedMs: 120_000 })

  // New evidence arrives after the assumptions exist -> the watcher flags contradictions.
  await withTenant(actor, async (c) => {
    for (const d of pack.docs.filter((x) => x.late)) loaded.docs[d.key] = (await ingestPackDoc(c, workspaceId, `demo:${pack.key}`, d, loaded.areas)).id
  })
  await drainQueue({ waitForDelayedMs: 120_000 })
  await withTenant(actor, (c) => runAssumptionWatch(c, workspaceId))

  // AI drafts: the first retro is approved by a human reviewer, the rest wait in the review queue.
  const reviewer = { workspaceId, userId: who.reviewer }
  const [first, ...rest] = pack.retros
  if (first) {
    const id = await withTenant(reviewer, (c) => draftRetro(c, workspaceId, loaded.experiments[first]!, null))
    await withTenant(reviewer, (c) => reviewLearning(c, reviewer, id, 'publish', 'Checked the numbers against the source readout.'))
  }
  for (const k of rest) await withTenant(actor, (c) => draftRetro(c, workspaceId, loaded.experiments[k]!, null))
  await drainQueue({ waitForDelayedMs: 60_000 })
  const [firstBrief, ...otherBriefs] = pack.briefs
  if (firstBrief) await withTenant(actor, (c) => draftBrief(c, workspaceId, loaded.areas[firstBrief]!, who.owner))
  for (const k of otherBriefs) await withTenant(actor, (c) => requestBriefDraft(c, actor, loaded.areas[k]!))
  await drainQueue({ waitForDelayedMs: 60_000 })
  return loaded
}

/**
 * Human steps that make every tab tell a story: one brief approved (Context
 * briefs), one contradiction confirmed by the owner (an invalidated
 * assumption), and a few questions in the shared Ask history.
 */
async function finishStory(ws: DemoWorkspace, workspaceId: string, owner: string, editor: string, users: Record<string, string>, log: (m: string) => void) {
  const asOwner = { workspaceId, userId: owner }
  const asEditor = { workspaceId, userId: editor }
  const pack = PACKS[ws.key]
  if (pack.briefs.length > 1) {
    const lastArea = pack.areas.find((a) => a.key === pack.briefs.at(-1))?.name
    const brief = await withTenant(asEditor, (c) =>
      maybeOne<{ id: string }>(c, `select b.id from briefs b join product_areas a on a.id = b.area_id where a.name = $1 and b.status = 'draft' order by b.created_at limit 1`, [lastArea]),
    )
    if (brief) await withTenant(asEditor, (c) => reviewBrief(c, asEditor, brief.id, 'publish', 'Timeline and citations checked.'))
  }
  if (ws.invalidate) {
    // Targeted re-scan so the story does not depend on which chunks the first broad scan picked.
    const target = await withTenant(asOwner, (c) => maybeOne<{ id: string }>(c, `select id from assumptions where statement = $1`, [ws.invalidate]))
    if (target) await withWorker(workspaceId, (c) => runAssumptionWatch(c, workspaceId, { assumptionId: target.id }))
    const flag = await withTenant(asOwner, (c) =>
      maybeOne<{ id: string }>(c, `select f.id from assumption_flags f join assumptions s on s.id = f.assumption_id where s.statement = $1 and f.kind = 'contradiction' and f.status = 'open' order by f.created_at limit 1`, [ws.invalidate]),
    )
    if (flag) await withTenant(asOwner, (c) => resolveFlag(c, asOwner, flag.id, 'confirmed', 'Confirmed by the latest data. Follow-up decision logged.'))
  }
  for (const { by, q } of ws.questions) {
    const ctx = { workspaceId, userId: users[by]! }
    try {
      await withTenant(ctx, (c) => answerQuestion(c, ctx, q))
    } catch (err) {
      log(`[seed] skipped question "${q}": ${(err as Error).message}`)
    }
  }
}

/** Deletes demo workspaces and accounts from earlier versions (only those exact names / emails). */
async function removeLegacyDemo(log: (m: string) => void) {
  const removed = await withOwner(async (c) => {
    const ws = await many<{ id: string; name: string }>(
      c,
      `select distinct w.id, w.name from workspaces w join memberships m on m.workspace_id = w.id and m.role = 'owner' join users u on u.id = m.user_id
       where u.email = any($1) and w.name = any($2)`,
      [LEGACY_EMAILS, LEGACY_WORKSPACES],
    )
    if (ws.length) await c.query(`delete from workspaces where id = any($1)`, [ws.map((w) => w.id)])
    // Only accounts left with no workspace at all are removed.
    const users = await c.query(`delete from users u where u.email = any($1) and not exists (select 1 from memberships m where m.user_id = u.id) returning email`, [LEGACY_EMAILS])
    return { ws: ws.map((w) => w.name), users: users.rowCount ?? 0 }
  })
  if (removed.ws.length || removed.users) log(`[seed] removed old demo data: ${removed.ws.join(', ') || 'no workspaces'}; ${removed.users} account(s)`)
}

/**
 * Makes a demo workspace look like it has been running for months:
 *  - demo connectors (Slack / Drive / Jira) with no credentials, so the worker
 *    never tries to call a real API, and every pack document is attached to
 *    its connector as if it had been synced;
 *  - ingestion and creation timestamps moved back to each record's real date,
 *    so the activity feed and the timeline read like the actual history;
 *  - a pipeline trail in the audit log (synced -> screened -> indexed).
 */
async function addPipeline(ws: DemoWorkspace, workspaceId: string, loaded: LoadedPack) {
  const pack = PACKS[ws.key]
  await withOwner(async (c) => {
    const connectorIds: Record<string, string> = {}
    for (const k of ws.connectors) {
      const r = await c.query<{ id: string }>(
        `insert into connectors (workspace_id, kind, name, config, status, last_synced_at) values ($1, $2, $3, $4, 'idle', now() - interval '12 minutes') returning id`,
        [workspaceId, k.kind, k.name, k.config],
      )
      connectorIds[k.kind] = r.rows[0]!.id
    }
    for (const d of pack.docs) {
      const id = loaded.docs[d.key]
      if (!id) continue
      const synced = d.sourceType !== 'upload'
      const at = `${d.date}T${synced ? '15:20' : '10:05'}:00Z`
      await c.query(
        `update documents set connector_id = $2, ingested_at = least(now(), $3::timestamptz + interval '7 minutes'),
           processed_at = least(now(), $3::timestamptz + interval '8 minutes') where id = $1`,
        [id, synced ? (connectorIds[d.sourceType] ?? null) : null, at],
      )
      const doc = await maybeOne<{ risk_score: number; chunks: number }>(c, `select d.risk_score, (select count(*)::int from chunks ch where ch.document_id = d.id) as chunks from documents d where d.id = $1`, [id])
      await c.query(
        `insert into audit_events (workspace_id, actor_id, action, entity, entity_id, data, created_at) values
           ($1, null, $2, 'document', $3, $4, $5::timestamptz + interval '7 minutes'),
           ($1, null, 'document.screened', 'document', $3, $6, $5::timestamptz + interval '7 minutes 20 seconds'),
           ($1, null, 'document.indexed', 'document', $3, $7, $5::timestamptz + interval '8 minutes')`,
        [
          workspaceId,
          synced ? 'connector.synced' : 'document.uploaded',
          id,
          { title: d.title, source: d.sourceType, connector: ws.connectors.find((k) => k.kind === d.sourceType)?.name ?? null },
          at,
          { title: d.title, risk: doc?.risk_score ?? 0, quarantined: (doc?.risk_score ?? 0) >= 0.7 },
          { title: d.title, chunks: doc?.chunks ?? 0 },
        ],
      )
    }
    for (const d of pack.decisions) {
      const id = loaded.decisions[d.key]
      if (id) await c.query(`update decisions set created_at = $2::timestamptz + interval '3 hours', updated_at = $2::timestamptz + interval '3 hours' where id = $1`, [id, `${d.date}T12:00:00Z`])
      if (id) await c.query(`update audit_events set created_at = $2::timestamptz + interval '3 hours' where entity_id = $1 and action = 'decision.created'`, [id, `${d.date}T12:00:00Z`])
    }
    for (const e of pack.experiments) {
      const id = loaded.experiments[e.key]
      if (id) await c.query(`update experiments set created_at = least(now(), $2::timestamptz - interval '5 days') where id = $1`, [id, `${e.startDate}T12:00:00Z`])
    }
    // The workspace itself existed before the first record.
    const first = [...pack.docs.map((d) => d.date), ...pack.decisions.map((d) => d.date)].sort()[0]
    if (first) {
      await c.query(`update workspaces set created_at = $2::timestamptz - interval '14 days' where id = $1`, [workspaceId, `${first}T09:00:00Z`])
      await c.query(`update audit_events set created_at = $2::timestamptz - interval '14 days' where workspace_id = $1 and action = 'workspace.created'`, [workspaceId, `${first}T09:00:00Z`])
    }
  })
}

/**
 * Makes the accounts listed in PLATFORM_OWNER_EMAILS co-owners of every demo
 * workspace. Only existing accounts are used: no account or password is ever
 * created for them, so they keep signing in with their own credentials.
 */
/**
 * The "Explore the demo" account (see lib/auth/demo.ts): owner of every demo
 * workspace, with a professional avatar. Idempotent.
 */
export async function addDemoExplorer(workspaceIds: string[], log: (m: string) => void = console.log) {
  if (!workspaceIds.length) return
  await withOwner(async (c) => {
    const existing = await maybeOne<{ id: string }>(c, `select id from users where email = $1`, [demoExplorer.email])
    const id = existing?.id ?? (await createUser(c, { name: demoExplorer.name, email: demoExplorer.email, password: DEMO_PASSWORD }))
    await c.query(`update users set avatar = coalesce(avatar, $2), avatar_updated_at = coalesce(avatar_updated_at, now()) where id = $1`, [id, 'style:professional:Alex Rivera-5'])
    const r = await c.query(
      `insert into memberships (workspace_id, user_id, role) select w, $1, 'owner' from unnest($2::uuid[]) w
       on conflict (workspace_id, user_id) do update set role = 'owner' where memberships.role <> 'owner'`,
      [id, workspaceIds],
    )
    if (!existing || r.rowCount) log(`[seed] demo explorer ${demoExplorer.email} owns ${workspaceIds.length} demo workspaces`)
  })
}

export async function addPlatformOwners(workspaceIds: string[], log: (m: string) => void = console.log) {
  const emails = env()
    .PLATFORM_OWNER_EMAILS.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (!emails.length || !workspaceIds.length) return
  const added = await withOwner(async (c) => {
    const r = await c.query(
      `insert into memberships (workspace_id, user_id, role)
       select w, u.id, 'owner' from users u cross join unnest($2::uuid[]) as w where u.email = any($1)
       on conflict (workspace_id, user_id) do update set role = 'owner'`,
      [emails, workspaceIds],
    )
    return r.rowCount ?? 0
  })
  if (added) log(`[seed] platform owners (${emails.join(', ')}) are co-owners of ${workspaceIds.length} demo workspaces`)
}

/**
 * Tasks board and a captured meeting for a demo workspace. Records are looked
 * up by title (pack keys -> titles), so this also back-fills existing demo
 * workspaces. Idempotent: skipped if the workspace already has tasks.
 */
export async function addWork(key: Pack['key'], workspaceId: string, log: (m: string) => void = console.log) {
  const pack = PACKS[key]
  const work = DEMO_WORK[key]
  const ws = DEMO_WORKSPACES.find((w) => w.key === key)!
  const owner = await withOwner((c) => maybeOne<{ id: string }>(c, `select u.id from users u where u.email = $1`, [ws.users.find((u) => u.role === 'owner')!.email]))
  if (!owner) return
  const actor = { workspaceId, userId: owner.id }
  const existing = await withTenant(actor, (c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from tasks`))
  if ((existing?.n ?? 0) > 0) return
  await withTenant(actor, async (c) => {
    const users = Object.fromEntries((await many<{ id: string; email: string }>(c, `select u.id, u.email from memberships m join users u on u.id = m.user_id`)).map((u) => [u.email, u.id]))
    const userId = (k: string) => users[ws.users.find((u) => u.key === k)?.email ?? ''] ?? null
    const idOf = async (table: 'decisions' | 'assumptions' | 'experiments', title: string | undefined) =>
      title ? ((await maybeOne<{ id: string }>(c, `select id from ${table} where ${table === 'assumptions' ? 'statement' : 'title'} = $1 limit 1`, [title]))?.id ?? null) : null
    const dTitle = (k?: string) => pack.decisions.find((d) => d.key === k)?.title
    const aTitle = (k?: string) => pack.assumptions.find((a) => a.key === k)?.statement
    const eTitle = (k?: string) => pack.experiments.find((e) => e.key === k)?.title
    const area = async (k?: string) => (k ? ((await maybeOne<{ id: string }>(c, `select id from product_areas where name = $1 limit 1`, [pack.areas.find((a) => a.key === k)?.name ?? ''])) ?? null)?.id ?? null : null)
    const ids: string[] = []
    for (const t of work.tasks) {
      const decisionId = await idOf('decisions', dTitle(t.decision))
      const areaId = decisionId ? ((await maybeOne<{ area_id: string | null }>(c, `select area_id from decisions where id = $1`, [decisionId]))?.area_id ?? null) : null
      const id = await saveTask(c, actor, {
        title: t.title,
        status: t.status,
        priority: t.priority,
        assigneeId: userId(t.assignee),
        dueDate: t.dueInDays === null ? null : new Date(Date.now() + t.dueInDays * 86_400_000).toISOString().slice(0, 10),
        estimate: t.estimate ?? null,
        decisionId,
        assumptionId: await idOf('assumptions', aTitle(t.assumption)),
        experimentId: await idOf('experiments', eTitle(t.experiment)),
        areaId,
        labels: t.labels ?? [],
      })
      ids.push(id)
      if (t.blockedBy !== undefined && ids[t.blockedBy]) await setBlockedBy(c, actor, id, [ids[t.blockedBy]!])
    }
    const m = work.meeting
    const meetingId = await startMeeting(c, actor, { title: m.title, attendees: m.attendees, areaId: await area(m.area), transcript: m.transcript })
    await c.query(`update meetings set started_at = now() - make_interval(days => $2), created_by = $3 where id = $1`, [meetingId, m.daysAgo, owner.id])
  })
  // End (index + extract) in its own transaction, then back-date it.
  await withTenant(actor, async (c) => {
    const m = await maybeOne<{ id: string }>(c, `select id from meetings order by started_at desc limit 1`)
    if (m) {
      await endMeeting(c, actor, m.id)
      await c.query(`update meetings set ended_at = started_at + interval '42 minutes' where id = $1`, [m.id])
    }
  })
  await drainQueue({ waitForDelayedMs: 30_000 })
  log(`[seed] ${ws.name}: tasks board and meeting added`)
}

/**
 * Cycles, roadmap dates and comment threads on top of the demo task board.
 * Idempotent: skipped when the workspace already has cycles, so it also
 * back-fills demos seeded before cycles existed.
 *
 * Layout (2-week cycles, today = day 0): two completed cycles ending 19 and 5
 * days ago, the active one running days -4..+9, and a planned one after it.
 */
export async function addPlanning(key: Pack['key'], workspaceId: string, log: (m: string) => void = console.log) {
  const plan = DEMO_PLANNING[key]
  const ws = DEMO_WORKSPACES.find((w) => w.key === key)!
  const ownerEmail = ws.users.find((u) => u.role === 'owner')!.email
  const owner = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from users where email = $1`, [ownerEmail]))
  if (!owner) return
  const actor = { workspaceId, userId: owner.id }
  const has = await withTenant(actor, (c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from cycles`))
  if ((has?.n ?? 0) > 0) return
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const users = await withTenant(actor, (c) => many<{ id: string; email: string; name: string }>(c, `select u.id, u.email, u.name from memberships m join users u on u.id = m.user_id`))
  const byKey = (k: string) => users.find((u) => u.email === ws.users.find((x) => x.key === k)?.email)
  const assignees = ws.users.filter((u) => u.role !== 'viewer').map((u) => byKey(u.key)?.id).filter(Boolean) as string[]

  await withTenant(actor, async (c) => {
    const windows: [number, number][] = [[-32, -19], [-18, -5], [-4, 9], [10, 23]] // back to back, no overlap
    const ids: string[] = []
    for (let i = 0; i < 4; i++) {
      const [a, b] = windows[i]!
      const status = i < 2 ? 'completed' : i === 2 ? 'active' : 'planned'
      const r = await c.query<{ id: string }>(
        `insert into cycles (workspace_id, number, name, goal, start_date, end_date, capacity, status, completed_at, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 = 'completed' then $6::date + interval '17 hours' end, $9) returning id`,
        [workspaceId, i + 1, `Cycle ${i + 1}`, plan.goals[i], day(a), day(b), i === 2 ? 20 : 18, status, owner.id],
      )
      ids.push(r.rows[0]!.id)
    }
    // Past cycles: finished tasks spread across each cycle, so velocity has history.
    let k = 0
    for (let p = 0; p < 2; p++) {
      const [a, b] = windows[p]!
      const titles = plan.history[p]!
      for (let j = 0; j < titles.length; j++) {
        const done = Math.round(a + ((b - a) * (j + 1)) / (titles.length + 0.5))
        const id = await saveTask(c, actor, { title: titles[j]!, status: 'done', priority: 'medium', assigneeId: assignees[k++ % assignees.length] ?? null, estimate: [2, 3, 5, 3][j % 4]!, startDate: day(a + j), dueDate: day(done), labels: [] })
        await c.query(`update tasks set cycle_id = $2, completed_at = $3::date + interval '15 hours', created_at = $4::date + interval '9 hours' where id = $1`, [id, ids[p], day(done), day(a)])
      }
    }
    // A carried-over task in cycle 2 that rolled into the current cycle is left open below.
    // Current cycle: everything already started or ready, with done tasks finished early in the cycle.
    const board = await many<{ id: string; status: string; due_date: string | null; estimate: number | null }>(c, `select id, status, due_date::text, estimate from tasks where cycle_id is null order by key`)
    let doneDay = -3
    for (const t of board) {
      if (t.status === 'backlog') {
        if (t.due_date) await c.query(`update tasks set cycle_id = $2, start_date = least(due_date, $3::date) where id = $1`, [t.id, ids[3], day(12)])
        continue
      }
      const len = Math.max(2, (t.estimate ?? 2) + 1)
      const start = t.due_date ? (t.due_date < day(-4) ? t.due_date : null) : null
      if (t.status === 'done') {
        await c.query(`update tasks set cycle_id = $2, completed_at = $3::date + interval '16 hours', start_date = $4::date, due_date = greatest(coalesce(due_date, $3::date), $4::date) where id = $1`, [t.id, ids[2], day(doneDay), day(doneDay - 2)])
        doneDay += 2
      } else {
        await c.query(`update tasks set cycle_id = $2, start_date = coalesce($3::date, case when due_date is not null then due_date - $4::int else null end) where id = $1`, [t.id, ids[2], start, len])
      }
    }
    // Roadmap: experiments without dates get a plausible window.
    await c.query(`update experiments set start_date = coalesce(start_date, current_date - 10), end_date = coalesce(end_date, coalesce(start_date, current_date - 10) + 21) where start_date is null or end_date is null`)
  })

  // Comment threads with @mentions (each in its own transaction, as the author).
  for (const th of plan.comments) {
    for (const m of th.thread) {
      const by = byKey(m.by)
      if (!by) continue
      const a = { workspaceId, userId: by.id }
      await withTenant(a, async (c) => {
        const target = await maybeOne<{ id: string }>(c, th.on === 'task' ? `select id from tasks where title = $1 limit 1` : `select id from decisions where title = $1 limit 1`, [th.title])
        if (!target) return
        const body = m.text.replace(/@([a-z]+)/g, (all, k: string) => {
          const u = byKey(k)
          return u ? `@[${u.name}](${u.id})` : all
        })
        await addComment(c, a, th.on, target.id, body)
      })
    }
  }
  log(`[seed] ${ws.name}: cycles, roadmap dates and comments added`)
}

/**
 * Context back-fill for demo workspaces (idempotent, see context-data.ts):
 * task descriptions and areas, the default area's description, avatars for
 * every demo person, extra comment threads, and the activity history.
 */
export async function addContext(key: Pack['key'], workspaceId: string, log: (m: string) => void = console.log) {
  const ctx = DEMO_CONTEXT[key]
  const ws = DEMO_WORKSPACES.find((w) => w.key === key)!
  await withOwner(async (c) => {
    for (const [email, avatar] of Object.entries(DEMO_AVATARS)) {
      // Give demo people their avatar unless they already have one (a photo or their own pick).
      await c.query(`update users set avatar = $2, avatar_updated_at = now() where email = $1 and avatar is null`, [email, avatar])
    }
    await c.query(`update product_areas set description = $2 where workspace_id = $1 and name = 'General' and description in ('', 'Default product area')`, [workspaceId, ctx.general])
    for (const [title, [area, description]] of Object.entries(ctx.tasks)) {
      await c.query(
        `update tasks set description = case when description = '' then $3 else description end,
                area_id = coalesce(area_id, (select id from product_areas where workspace_id = $1 and name = $4))
         where workspace_id = $1 and title = $2`,
        [workspaceId, title, description, area],
      )
    }
  })
  // Comment threads, once (each comment as its author, through RLS).
  const users = await withOwner((c) => many<{ id: string; email: string; name: string }>(c, `select u.id, u.email, u.name from memberships m join users u on u.id = m.user_id where m.workspace_id = $1`, [workspaceId]))
  const byKey = (k: string) => users.find((u) => u.email === ws.users.find((x) => x.key === k)?.email)
  for (const th of ctx.comments) {
    const target = await withOwner((c) =>
      th.on === 'assumption'
        ? maybeOne<{ id: string; kind: 'assumption' | 'decision' }>(c, `select id, 'assumption' as kind from assumptions where workspace_id = $1 and statement like $2 limit 1`, [workspaceId, th.match])
        : maybeOne<{ id: string; kind: 'assumption' | 'decision' }>(c, `select d.id, 'decision' as kind from experiments e join decisions d on d.id = e.decision_id where e.workspace_id = $1 and e.title like $2 limit 1`, [workspaceId, th.match]),
    )
    if (!target) continue
    const first = byKey(th.thread[0]!.by)
    const seen = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from comments where workspace_id = $1 and target_id = $2 and body like $3`, [workspaceId, target.id, `${th.thread[0]!.text.slice(0, 40)}%`]))
    if (!first || seen?.n) continue
    for (const m of th.thread) {
      const by = byKey(m.by)
      if (!by) continue
      const a = { workspaceId, userId: by.id }
      const body = m.text.replace(/@([a-z]+)/g, (all, k: string) => {
        const u = byKey(k)
        return u ? `@[${u.name}](${u.id})` : all
      })
      await withTenant(a, (c) => addComment(c, a, target.kind, target.id, body))
    }
  }
  await addHistory(workspaceId, log)
  log(`[seed] ${ws.name}: context back-filled`)
}
