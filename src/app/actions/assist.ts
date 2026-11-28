'use server'

import { DemoRestrictedError, assertNotDemo } from '@/lib/auth/demo'
import { revalidatePath } from 'next/cache'
import { PERSONAL_DEFAULT_MODEL, removePersonalKey, savePersonalKey } from '@/lib/ai/personal-keys'
import { z } from 'zod'
import { type FormState, lines, runAction, str, toFormState } from '@/lib/actions'
import type { StructuredDecision } from '@/lib/ai/schemas'
import { KeyError, PROVIDER_INFO, getWorkspaceKeyInfo, removeWorkspaceKey, saveWorkspaceKey, verifyKey } from '@/lib/ai/workspace-keys'
import { type WorkspaceContext, requireUser, requireWorkspace, tenantOf, tenantTx } from '@/lib/auth/session'
import { maybeOne } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { IntegrationError, connectSlackWithToken, disconnectConnector, listDriveFolders, parseFolderRef, setDriveFolders, setSlackChannels } from '@/lib/integrations/manage'
import { SampleError, loadSamplePack, removeSampleData } from '@/lib/seed/packs'
import { structureDecision, suggestSignals } from '@/lib/services/assist'
import { audit } from '@/lib/services/audit'
import { saveAssumption, saveDecision } from '@/lib/services/records'
import { isUuid, isoDateFromNowServer } from '@/lib/validation'

const actor = (ctx: WorkspaceContext) => ({ workspaceId: ctx.workspace.id, userId: ctx.user.id })

function friendly(err: unknown): FormState {
  if (err instanceof IntegrationError || err instanceof SampleError || err instanceof DemoRestrictedError) return { error: err.message }
  return toFormState(err)
}

// ---------------------------------------------------------------------------
// Quick log (keyboard shortcut "D" / Cmd+Shift+D)
// ---------------------------------------------------------------------------

export type StructureState = { draft?: StructuredDecision; provider?: string; error?: string; text?: string }

/** AI-structures a free-text note into decision fields. Nothing is saved here. */
export async function structureNoteAction(_: StructureState, fd: FormData): Promise<StructureState> {
  const text = str(fd, 'note').trim()
  if (text.length < 10) return { error: 'Write a sentence or two about what was decided and why.', text }
  if (text.length > 6000) return { error: 'Keep notes under 6,000 characters.', text }
  try {
    const r = await tenantTx('editor', (c, ctx) => structureDecision(c, ctx.workspace.id, text, { userId: ctx.user.id }))
    return { draft: r.draft, provider: r.provider, text }
  } catch (err) {
    return { error: friendly(err).error, text }
  }
}

export type QuickSaveState = FormState & { decisionId?: string }

export async function quickSaveDecisionAction(_: QuickSaveState, fd: FormData): Promise<QuickSaveState> {
  try {
    const id = await tenantTx('editor', async (c, ctx) => {
      const a = actor(ctx)
      const areaId = str(fd, 'areaId') || null
      const assumptionIds: string[] = []
      for (const statement of lines(fd, 'assumptions').slice(0, 5)) {
        if (statement.length < 5) continue
        assumptionIds.push(await saveAssumption(c, a, { statement: statement.slice(0, 500), ownerId: ctx.user.id, confidence: 0.6, reviewDate: isoDateFromNowServer(90), areaId }))
      }
      return saveDecision(c, a, {
        title: str(fd, 'title'),
        context: str(fd, 'context'),
        options: lines(fd, 'options').map((t) => ({ title: t.slice(0, 200), description: '', pros: '', cons: '' })),
        choice: str(fd, 'choice'),
        rationale: str(fd, 'rationale'),
        ownerId: ctx.user.id,
        decidedAt: str(fd, 'decidedAt') || isoDateFromNowServer(0),
        areaId,
        status: 'decided',
        assumptionIds,
      })
    })
    revalidatePath('/decisions')
    revalidatePath('/dashboard')
    return { ok: true, decisionId: id, message: 'Decision logged.' }
  } catch (err) {
    return friendly(err)
  }
}

export type SignalState = { signals?: string[]; provider?: string; error?: string }

export async function suggestSignalsAction(_: SignalState, fd: FormData): Promise<SignalState> {
  const statement = str(fd, 'statement').trim()
  if (statement.length < 5) return { error: 'Write the assumption first.' }
  try {
    return await tenantTx('editor', (c, ctx) => suggestSignals(c, ctx.workspace.id, statement, '', ctx.user.id))
  } catch (err) {
    return { error: friendly(err).error }
  }
}

// ---------------------------------------------------------------------------
// Onboarding: sample projects
// ---------------------------------------------------------------------------

export async function loadSampleAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const key = z.enum(['saas', 'ai-agent', 'pm-saas', 'billing']).parse(str(fd, 'pack'))
    await tenantTx('editor', (c, ctx) => loadSamplePack(c, actor(ctx), key))
    return { revalidate: ['/dashboard', '/decisions', '/assumptions', '/sources'], message: 'Sample project loaded. Indexing and AI drafts run in the background (about a minute).' }
  })
}

export async function removeSampleAction(): Promise<FormState> {
  try {
    const n = await tenantTx('admin', (c, ctx) => {
      assertNotDemo(ctx.user, 'Removing sample data')
      return removeSampleData(c, actor(ctx))
    })
    revalidatePath('/', 'layout')
    return { ok: true, message: n ? 'Sample data removed.' : 'There was no sample data.' }
  } catch (err) {
    return friendly(err)
  }
}

// ---------------------------------------------------------------------------
// Connectors
// ---------------------------------------------------------------------------

async function adminCtx() {
  const ctx = await requireWorkspace('admin')
  return { ctx, t: tenantOf(ctx) }
}

export type ConnectState = FormState & { connectorId?: string }

export async function connectSlackTokenAction(_: ConnectState, fd: FormData): Promise<ConnectState> {
  try {
    const { t } = await adminCtx()
    const id = await connectSlackWithToken(t, str(fd, 'botToken'))
    revalidatePath('/sources/connect')
    return { ok: true, connectorId: id, message: 'Slack connected. Now choose channels to sync.' }
  } catch (err) {
    return friendly(err)
  }
}

export async function saveSlackChannelsAction(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const { t } = await adminCtx()
    const id = str(fd, 'connectorId')
    if (!isUuid(id)) return { error: 'Unknown connector.' }
    const r = await setSlackChannels(t, id, fd.getAll('channel').map(String))
    revalidatePath(`/sources/connectors/${id}`)
    return {
      ok: true,
      message: `Saved. ${r.joined ? `Productlore joined ${r.joined} channel(s). ` : ''}Sync queued.${r.skipped.length ? ` Skipped: ${r.skipped.join('; ')}` : ''}`,
    }
  } catch (err) {
    return friendly(err)
  }
}

export type FolderSearchState = { folders?: { id: string; name: string; modifiedTime: string; shared: boolean }[]; error?: string; query?: string }

export async function searchDriveFoldersAction(_: FolderSearchState, fd: FormData): Promise<FolderSearchState> {
  try {
    const { t } = await adminCtx()
    const id = str(fd, 'connectorId')
    if (!isUuid(id)) return { error: 'Unknown connector.' }
    const query = str(fd, 'q').slice(0, 100)
    return { folders: await listDriveFolders(t, id, query), query }
  } catch (err) {
    return { error: friendly(err).error }
  }
}

export async function saveDriveFoldersAction(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const { t } = await adminCtx()
    const id = str(fd, 'connectorId')
    if (!isUuid(id)) return { error: 'Unknown connector.' }
    const picked = fd.getAll('folder').map(String).map((v) => {
      const [fid, ...name] = v.split('::')
      return { id: fid!, name: name.join('::') || fid! }
    })
    for (const ref of lines(fd, 'folderUrls')) {
      const fid = parseFolderRef(ref)
      if (fid) picked.push({ id: fid, name: fid })
    }
    if (picked.length === 0) return { error: 'Pick at least one folder (or paste a folder link).' }
    await setDriveFolders(t, id, picked)
    revalidatePath(`/sources/connectors/${id}`)
    return { ok: true, message: `Saved ${picked.length} folder(s). First sync queued; documents appear in Sources as they are indexed.` }
  } catch (err) {
    return friendly(err)
  }
}

export async function syncNowAction(fd: FormData) {
  const { ctx } = await adminCtx()
  const id = str(fd, 'connectorId')
  if (!isUuid(id)) return
  await tenantTx('admin', (c) => enqueue(c, ctx.workspace.id, 'connector.sync', { connectorId: id }, { dedupeKey: `sync:${id}`, priority: 40 }))
  revalidatePath(`/sources/connectors/${id}`)
}

export async function disconnectAction(fd: FormData) {
  const { t } = await adminCtx()
  const id = str(fd, 'connectorId')
  if (isUuid(id)) await disconnectConnector(t, id)
  revalidatePath('/sources/connect')
  const { redirect } = await import('next/navigation')
  redirect('/sources/connect')
}


// ---------------------------------------------------------------------------
// Workspace AI policy
// ---------------------------------------------------------------------------

async function queueReindex(c: Parameters<Parameters<typeof tenantTx>[1]>[0], workspaceId: string) {
  const docs = await c.query<{ id: string }>(`select id from documents`)
  for (const d of docs.rows) await enqueue(c, workspaceId, 'document.process', { documentId: d.id }, { dedupeKey: `doc:${d.id}`, priority: 90 })
  const decs = await c.query<{ id: string }>(`select id from decisions`)
  for (const d of decs.rows) await enqueue(c, workspaceId, 'decision.index', { decisionId: d.id }, { dedupeKey: `decision:${d.id}`, priority: 90 })
  const ls = await c.query<{ id: string }>(`select id from learnings where status = 'published'`)
  for (const l of ls.rows) await enqueue(c, workspaceId, 'learning.index', { learningId: l.id }, { dedupeKey: `learning:${l.id}`, priority: 90 })
}

/** Admins: add or replace this workspace's own AI key. The key is verified with a tiny call before it is saved. */
export async function saveAiKeyAction(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const provider = z.enum(['gemini', 'openai', 'anthropic']).parse(str(fd, 'provider'))
    const key = z.string().trim().min(20, 'Paste the full API key').max(300).parse(str(fd, 'apiKey'))
    const info = PROVIDER_INFO[provider]
    if (!info.keyPattern.test(key)) return { error: `That does not look like a ${info.label} key.` }
    const model = z.string().trim().max(100).regex(/^[\w.:\/-]*$/, 'Invalid model name').parse(str(fd, 'model')) || info.defaultModel
    const ctx = await requireWorkspace('admin')
    assertNotDemo(ctx.user, 'Adding an AI key')
    await verifyKey(provider, model, key)
    const before = await getWorkspaceKeyInfo(ctx.workspace.id)
    await saveWorkspaceKey(ctx.workspace.id, ctx.user.id, provider, model, key)
    await tenantTx('admin', async (c) => {
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'ai_key.saved', entity: 'workspace', entityId: ctx.workspace.id, data: { provider, model } })
      // Search vectors depend on the embedding provider: re-index when it changes.
      if (info.embeds && before?.provider !== provider) await queueReindex(c, ctx.workspace.id)
    })
    revalidatePath('/settings')
    return { ok: true, message: `${info.label} key verified and saved. This workspace now uses ${model}.` }
  } catch (err) {
    if (err instanceof KeyError) return { error: err.message }
    return friendly(err)
  }
}

/**
 * Any signed-in person: save a personal Gemini key. It is used for the AI work
 * they start, in every workspace, before the workspace or server key.
 * Verified with one tiny call before it is stored (encrypted).
 */
export async function savePersonalAiKeyAction(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const user = await requireUser()
    assertNotDemo(user, 'Adding an AI key')
    const key = z.string().trim().min(20, 'Paste the full API key').max(300).parse(str(fd, 'apiKey'))
    if (!PROVIDER_INFO.gemini.keyPattern.test(key)) return { error: 'That does not look like a Gemini API key. It usually starts with "AIza" or "AQ.".' }
    const model = z.string().trim().max(100).regex(/^[\w.:\/-]*$/, 'Invalid model name').parse(str(fd, 'model')) || PERSONAL_DEFAULT_MODEL
    await savePersonalKey(user.id, model, key)
    revalidatePath('/settings')
    return { ok: true, message: `Your Gemini key is verified and saved. AI you start now uses ${model} on your own quota.` }
  } catch (err) {
    if (err instanceof KeyError) return { error: err.message }
    return friendly(err)
  }
}

export async function removePersonalAiKeyAction(): Promise<FormState> {
  try {
    const user = await requireUser()
    await removePersonalKey(user.id)
    revalidatePath('/settings')
    return { ok: true, message: 'Your personal key was removed. AI now uses the workspace or server key.' }
  } catch (err) {
    return friendly(err)
  }
}

export async function removeAiKeyAction(): Promise<FormState> {
  try {
    const ctx = await requireWorkspace('admin')
    assertNotDemo(ctx.user, 'Removing the AI key')
    const before = await getWorkspaceKeyInfo(ctx.workspace.id)
    if (!before) return { ok: true, message: 'No workspace key was set.' }
    await removeWorkspaceKey(ctx.workspace.id)
    await tenantTx('admin', async (c) => {
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'ai_key.removed', entity: 'workspace', entityId: ctx.workspace.id, data: { provider: before.provider } })
      if (PROVIDER_INFO[before.provider].embeds) await queueReindex(c, ctx.workspace.id)
    })
    revalidatePath('/settings')
    return { ok: true, message: 'Workspace key removed. The server default AI is used again.' }
  } catch (err) {
    return friendly(err)
  }
}

export async function setExternalAiAction(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const enabled = str(fd, 'enabled') === 'true'
    await tenantTx('admin', async (c, ctx) => {
      const before = await maybeOne<{ v: string | null }>(c, `select settings->>'externalAi' as v from workspaces where id = $1`, [ctx.workspace.id])
      await c.query(`update workspaces set settings = settings || $2 where id = $1`, [ctx.workspace.id, { externalAi: enabled }])
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'workspace.external_ai', entity: 'workspace', entityId: ctx.workspace.id, data: { enabled } })
      const wasEnabled = before?.v !== 'false'
      if (wasEnabled !== enabled) {
        // Embeddings change with the policy: re-index so search keeps working well.
        const docs = await c.query<{ id: string }>(`select id from documents`)
        for (const d of docs.rows) await enqueue(c, ctx.workspace.id, 'document.process', { documentId: d.id }, { dedupeKey: `doc:${d.id}`, priority: 90 })
        const decs = await c.query<{ id: string }>(`select id from decisions`)
        for (const d of decs.rows) await enqueue(c, ctx.workspace.id, 'decision.index', { decisionId: d.id }, { dedupeKey: `decision:${d.id}`, priority: 90 })
        const ls = await c.query<{ id: string }>(`select id from learnings where status = 'published'`)
        for (const l of ls.rows) await enqueue(c, ctx.workspace.id, 'learning.index', { learningId: l.id }, { dedupeKey: `learning:${l.id}`, priority: 90 })
      }
    })
    revalidatePath('/settings')
    return { ok: true, message: enabled ? 'External AI enabled. Re-indexing in the background.' : 'External AI disabled: Productlore now runs fully offline for this workspace. Re-indexing in the background.' }
  } catch (err) {
    return friendly(err)
  }
}
