'use server'

import { assertNotDemo } from '@/lib/auth/demo'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { type FormState, lines, runAction, str, toFormState } from '@/lib/actions'
import { type Role, requireWorkspace, tenantOf, tenantTx } from '@/lib/auth/session'
import { withTenant } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { encryptSecret, hashToken, randomToken } from '@/lib/security/crypto'
import { CONNECTORS } from '@/lib/connectors'
import { env } from '@/lib/env'
import { audit } from '@/lib/services/audit'
import { type AnswerResult, answerQuestion, loadAnswer } from '@/lib/services/qa'
import { type StoredSummary, generateWorkspaceSummary } from '@/lib/services/workspace-summary'
import { isUuid } from '@/lib/validation'
import { FileError, extractFile } from '@/lib/files/extract'
import { type TaskStatus, moveTask, queuePushIfSynced, saveTask, scheduleTask, setBlockedBy } from '@/lib/services/tasks'
import { assignToCycle, completeCycle, saveCycle, startCycle } from '@/lib/services/cycles'
import { type CommentTarget, addComment, deleteComment, listComments } from '@/lib/services/comments'
import { type ShareTarget, createShareLink, revokeShareLink } from '@/lib/services/shares'
import { appendTranscript, endMeeting, getMeeting, markAccepted, saveTranscript, startMeeting } from '@/lib/services/meetings'
import {
  NotFoundError,
  createArea,
  deleteDecision,
  linkEvidence,
  requestBriefDraft,
  requestRetroDraft,
  resolveFlag,
  revalidateAssumption,
  reviewBrief,
  reviewLearning,
  saveAssumption,
  saveDecision,
  saveExperiment,
  unlinkEvidence,
  updateLearningDraft,
  uploadDocument,
} from '@/lib/services/records'

const actorOf = (ctx: Awaited<ReturnType<typeof requireWorkspace>>) => ({ workspaceId: ctx.workspace.id, userId: ctx.user.id })

// ---------------------------------------------------------------------------
// Q&A
// ---------------------------------------------------------------------------

export type AskState = { result?: AnswerResult; error?: string; question?: string; nonce?: number }

export async function askAction(_: AskState, fd: FormData): Promise<AskState> {
  const question = str(fd, 'question').trim().replace(/\s+/g, ' ')
  const nonce = Date.now()
  if (question.length < 3) return { error: 'Ask a longer question.', question, nonce }
  if (question.length > 1000) return { error: 'Questions are limited to 1000 characters.', question, nonce }
  try {
    const areaId = str(fd, 'areaId') || null
    const refresh = str(fd, 'refresh') === '1'
    const result = await tenantTx('viewer', (c, ctx) => answerQuestion(c, tenantOf(ctx), question, { areaId, refresh }))
    revalidatePath('/ask')
    return { result, question, nonce }
  } catch (err) {
    return { error: toFormState(err).error, question, nonce }
  }
}

/** Re-open a previously asked question from the history list (no model call). */
export async function openAnswerAction(_: AskState, fd: FormData): Promise<AskState> {
  const id = str(fd, 'id')
  if (!isUuid(id)) return { error: 'Unknown question.', nonce: Date.now() }
  const r = await tenantTx('viewer', (c) => loadAnswer(c, id))
  return r ? { result: r.result, question: r.question, nonce: Date.now() } : { error: 'That question is no longer available.', nonce: Date.now() }
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

function parseOptions(fd: FormData) {
  const titles = fd.getAll('optionTitle').map(String)
  const descs = fd.getAll('optionDescription').map(String)
  const pros = fd.getAll('optionPros').map(String)
  const cons = fd.getAll('optionCons').map(String)
  return titles
    .map((title, i) => ({ title: title.trim(), description: descs[i] ?? '', pros: pros[i] ?? '', cons: cons[i] ?? '' }))
    .filter((o) => o.title.length > 0)
}

export async function saveDecisionAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id') || undefined
    const decisionId = await tenantTx('editor', (c, ctx) =>
      saveDecision(
        c,
        actorOf(ctx),
        {
          title: str(fd, 'title'),
          context: str(fd, 'context'),
          options: parseOptions(fd),
          choice: str(fd, 'choice'),
          rationale: str(fd, 'rationale'),
          ownerId: str(fd, 'ownerId'),
          decidedAt: str(fd, 'decidedAt'),
          areaId: str(fd, 'areaId'),
          status: (str(fd, 'status') || 'decided') as 'decided',
          assumptionIds: fd.getAll('assumptionIds').map(String).filter(Boolean),
        },
        id,
      ),
    )
    return { redirectTo: `/decisions/${decisionId}`, revalidate: ['/decisions'] }
  })
}

export async function deleteDecisionAction(fd: FormData) {
  await tenantTx('editor', (c, ctx) => deleteDecision(c, actorOf(ctx), str(fd, 'id')))
  redirect('/decisions')
}

export async function linkEvidenceAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const target = str(fd, 'target') as 'decision' | 'assumption'
    const targetId = str(fd, 'targetId')
    await tenantTx('editor', (c, ctx) =>
      linkEvidence(c, actorOf(ctx), { target, targetId, documentId: str(fd, 'documentId'), note: str(fd, 'note'), stance: (str(fd, 'stance') || 'supports') as 'supports' }),
    )
    return { revalidate: [`/${target}s/${targetId}`], message: 'Evidence linked.' }
  })
}

export async function unlinkEvidenceAction(fd: FormData) {
  await tenantTx('editor', (c, ctx) => unlinkEvidence(c, actorOf(ctx), str(fd, 'id')))
  revalidatePath(str(fd, 'path') || '/decisions')
}

// ---------------------------------------------------------------------------
// Assumptions
// ---------------------------------------------------------------------------

export async function saveAssumptionAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id') || undefined
    const assumptionId = await tenantTx('editor', (c, ctx) =>
      saveAssumption(
        c,
        actorOf(ctx),
        {
          statement: str(fd, 'statement'),
          ownerId: str(fd, 'ownerId'),
          confidence: Number(str(fd, 'confidence')) / 100,
          reviewDate: str(fd, 'reviewDate'),
          invalidationSignals: lines(fd, 'invalidationSignals'),
          areaId: str(fd, 'areaId'),
          status: (str(fd, 'status') || 'active') as 'active',
        },
        id,
      ),
    )
    return { redirectTo: `/assumptions/${assumptionId}`, revalidate: ['/assumptions'] }
  })
}

export async function revalidateAssumptionAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id')
    await tenantTx('editor', (c, ctx) => revalidateAssumption(c, actorOf(ctx), id, { confidence: Number(str(fd, 'confidence')) / 100, reviewDate: str(fd, 'reviewDate'), note: str(fd, 'note') || undefined }))
    return { revalidate: [`/assumptions/${id}`, '/assumptions'], message: 'Assumption revalidated; decay clock reset.' }
  })
}

export async function resolveFlagAction(fd: FormData) {
  const resolution = str(fd, 'resolution') as 'confirmed' | 'dismissed'
  await tenantTx('editor', (c, ctx) => resolveFlag(c, actorOf(ctx), str(fd, 'flagId'), resolution, str(fd, 'note') || undefined))
  revalidatePath('/assumptions', 'layout')
  revalidatePath('/dashboard')
}

export async function runWatchNowAction(): Promise<FormState> {
  return runAction(async () => {
    await tenantTx('editor', (c, ctx) => enqueue(c, ctx.workspace.id, 'assumptions.watch', { fullScan: true }, { dedupeKey: 'watch-full', priority: 20 }))
    return { message: 'Watcher queued. Flags will appear here shortly.', revalidate: ['/assumptions'] }
  })
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export async function uploadDocumentAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    let content = str(fd, 'content')
    let title = str(fd, 'title')
    let image: { mime: string; dataUrl: string; bytes: number; name: string } | null = null
    const file = fd.get('file')
    const named = file instanceof File && file.name && file.name !== 'undefined' && file.name !== 'blob'
    if (named && file.size === 0) throw new z.ZodError([{ code: 'custom', path: ['file'], message: `“${file.name}” is empty. Choose a file with some content.`, input: undefined }])
    if (!(file instanceof File && file.size > 0) && !content.trim()) throw new z.ZodError([{ code: 'custom', path: ['content'], message: 'Add a file or paste some text to add a source.', input: undefined }])
    if (file instanceof File && file.size > 0) {
      const x = await extractFile(file).catch((err) => {
        throw new z.ZodError([{ code: 'custom', path: ['file'], message: err instanceof FileError ? err.message : 'Could not read that file', input: undefined }])
      })
      title ||= file.name.replace(/\.[a-z0-9]+$/i, '')
      if (x.kind === 'text') {
        content = [content.trim(), x.text].filter(Boolean).join('\n\n')
      } else {
        image = { mime: x.mime, dataUrl: x.dataUrl, bytes: x.bytes, name: file.name.slice(0, 200) }
        // Images are kept as attachments; their caption/notes are what gets indexed.
        content = content.trim() || `Image: ${file.name}`
      }
    }
    const id = await tenantTx('editor', async (c, ctx) => {
      const docId = await uploadDocument(c, actorOf(ctx), {
        title,
        content,
        sourceType: (str(fd, 'sourceType') || 'upload') as 'upload',
        url: str(fd, 'url'),
        author: str(fd, 'author'),
        sourceDate: str(fd, 'sourceDate'),
        areaId: str(fd, 'areaId'),
      })
      if (image) {
        await c.query(
          `insert into attachments (workspace_id, target, target_id, file_name, mime, bytes, caption, data_url, document_id, created_by) values ($1, 'document', $2, $3, $4, $5, $6, $7, $2, $8)`,
          [ctx.workspace.id, docId, image.name, image.mime, image.bytes, str(fd, 'content').slice(0, 300), image.dataUrl, ctx.user.id],
        )
      }
      return docId
    })
    return { redirectTo: `/sources/${id}`, revalidate: ['/sources'] }
  })
}

/**
 * Attach a file to a decision, assumption or experiment. Documents (PDF, Word,
 * Excel, CSV, text) are also ingested as a source and linked as evidence, so
 * they become searchable and citable; images are stored as attachments.
 */
export async function attachFileAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const target = z.enum(['decision', 'assumption', 'experiment']).parse(str(fd, 'target'))
    const targetId = z.string().uuid().parse(str(fd, 'targetId'))
    const caption = str(fd, 'caption').trim().slice(0, 300)
    const file = fd.get('file')
    if (!(file instanceof File) || file.size === 0) throw new z.ZodError([{ code: 'custom', path: ['file'], message: 'Choose a file to attach', input: undefined }])
    const x = await extractFile(file).catch((err) => {
      throw new z.ZodError([{ code: 'custom', path: ['file'], message: err instanceof FileError ? err.message : 'Could not read that file', input: undefined }])
    })
    const path = target === 'decision' ? `/decisions/${targetId}` : target === 'assumption' ? `/assumptions/${targetId}` : `/experiments/${targetId}`
    await tenantTx('editor', async (c, ctx) => {
      const table = target === 'decision' ? 'decisions' : target === 'assumption' ? 'assumptions' : 'experiments'
      const exists = await c.query(`select area_id from ${table} where id = $1`, [targetId])
      if (!exists.rowCount) throw new NotFoundError('Record not found')
      const areaId = (exists.rows[0] as { area_id: string | null }).area_id
      let documentId: string | null = null
      if (x.kind === 'text') {
        documentId = await uploadDocument(c, actorOf(ctx), { title: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 300), content: [caption, x.text].filter(Boolean).join('\n\n'), sourceType: 'upload', url: '', author: ctx.user.name, sourceDate: '', areaId: areaId ?? '' })
        if (target !== 'experiment') await linkEvidence(c, actorOf(ctx), { target, targetId, documentId, stance: 'context', note: caption || `Attached ${x.format}` })
      }
      await c.query(
        `insert into attachments (workspace_id, target, target_id, file_name, mime, bytes, caption, data_url, document_id, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [ctx.workspace.id, target, targetId, file.name.slice(0, 200), x.kind === 'image' ? x.mime : (file.type || 'application/octet-stream').toLowerCase().replace(/[^a-z0-9/.+-]/g, '') || 'application/octet-stream', Math.min(file.size, 3145728), caption, x.kind === 'image' ? x.dataUrl : null, documentId, ctx.user.id],
      )
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'attachment.added', entity: target, entityId: targetId, data: { title: file.name.slice(0, 200) } })
    })
    return { revalidate: [path], message: x.kind === 'image' ? 'Image attached' : `${x.format} attached and indexed as a source` }
  })
}

export async function deleteAttachmentAction(fd: FormData) {
  const id = str(fd, 'id')
  if (!isUuid(id)) return
  const path = await tenantTx('editor', async (c) => {
    const r = await c.query<{ target: string; target_id: string }>(`delete from attachments where id = $1 returning target, target_id`, [id])
    const t = r.rows[0]
    return t ? (t.target === 'decision' ? `/decisions/${t.target_id}` : t.target === 'assumption' ? `/assumptions/${t.target_id}` : t.target === 'experiment' ? `/experiments/${t.target_id}` : `/sources/${t.target_id}`) : null
  })
  if (path) revalidatePath(path)
}

export async function reprocessDocumentAction(fd: FormData) {
  const id = str(fd, 'id')
  await tenantTx('editor', (c, ctx) => enqueue(c, ctx.workspace.id, 'document.process', { documentId: id }, { dedupeKey: `doc:${id}`, priority: 50 }))
  revalidatePath(`/sources/${id}`)
}

// ---------------------------------------------------------------------------
// Experiments, learnings, briefs
// ---------------------------------------------------------------------------

function parseMetrics(fd: FormData) {
  const names = fd.getAll('metricName').map(String)
  const get = (k: string) => fd.getAll(k).map(String)
  const [units, dirs, base, pred, act] = [get('metricUnit'), get('metricDirection'), get('metricBaseline'), get('metricPredicted'), get('metricActual')]
  return names
    .map((name, i) => ({ name: name.trim(), unit: units[i] ?? '', direction: (dirs[i] || 'increase') as 'increase', baseline: base[i] ?? '', predicted: pred[i] ?? '', actual: act[i] ?? '' }))
    .filter((m) => m.name)
}

export async function saveExperimentAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id') || undefined
    const expId = await tenantTx('editor', (c, ctx) =>
      saveExperiment(
        c,
        actorOf(ctx),
        {
          title: str(fd, 'title'),
          kind: (str(fd, 'kind') || 'experiment') as 'experiment',
          hypothesis: str(fd, 'hypothesis'),
          status: (str(fd, 'status') || 'running') as 'running',
          startDate: str(fd, 'startDate'),
          endDate: str(fd, 'endDate'),
          ownerId: str(fd, 'ownerId'),
          decisionId: str(fd, 'decisionId'),
          areaId: str(fd, 'areaId'),
          notes: str(fd, 'notes'),
          metrics: parseMetrics(fd) as never,
        },
        id,
      ),
    )
    return { redirectTo: `/experiments/${expId}`, revalidate: ['/experiments'] }
  })
}

export async function draftRetroAction(fd: FormData) {
  const id = str(fd, 'experimentId')
  await tenantTx('editor', (c, ctx) => requestRetroDraft(c, actorOf(ctx), id))
  revalidatePath(`/experiments/${id}`)
}

export async function updateLearningAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id')
    await tenantTx('editor', (c, ctx) => updateLearningDraft(c, actorOf(ctx), id, { title: str(fd, 'title'), summary: str(fd, 'summary') }))
    return { revalidate: [`/library/${id}`], message: 'Draft saved.' }
  })
}

export async function reviewLearningAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id')
    const decision = str(fd, 'decision') as 'publish' | 'reject' | 'unpublish'
    await tenantTx('editor', (c, ctx) => reviewLearning(c, actorOf(ctx), id, decision, str(fd, 'note') || undefined))
    return { revalidate: [`/library/${id}`, '/library', '/review'], message: decision === 'publish' ? 'Published to the Learning Library.' : decision === 'reject' ? 'Draft rejected.' : 'Moved back to draft.' }
  })
}

export async function generateBriefAction(fd: FormData) {
  const areaId = str(fd, 'areaId')
  await tenantTx('editor', (c, ctx) => requestBriefDraft(c, actorOf(ctx), areaId))
  revalidatePath('/briefs')
}

export async function reviewBriefAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id')
    const decision = str(fd, 'decision') as 'publish' | 'reject'
    await tenantTx('editor', (c, ctx) => reviewBrief(c, actorOf(ctx), id, decision, str(fd, 'note') || undefined))
    return { revalidate: [`/briefs/${id}`, '/briefs', '/review'], message: decision === 'publish' ? 'Brief published.' : 'Brief rejected.' }
  })
}

export async function createAreaAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    await tenantTx('editor', (c, ctx) => createArea(c, actorOf(ctx), { name: str(fd, 'name'), description: str(fd, 'description') }))
    return { revalidate: ['/briefs', '/settings'], message: 'Product area created.' }
  })
}

export async function updateAreaAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = z.string().uuid().parse(str(fd, 'id'))
    const v = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000) }).parse({ name: str(fd, 'name'), description: str(fd, 'description') })
    await tenantTx('editor', async (c, ctx) => {
      const r = await c.query(`update product_areas set name = $2, description = $3 where id = $1`, [id, v.name, v.description])
      if (!r.rowCount) throw new NotFoundError('Product area not found')
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'area.updated', entity: 'product_area', entityId: id })
    })
    return { revalidate: ['/settings', '/timeline', '/briefs'], message: 'Product area updated' }
  })
}

/** Records in the area are kept and become unassigned; only its briefs are removed. */
export async function deleteAreaAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = z.string().uuid().parse(str(fd, 'id'))
    await tenantTx('admin', async (c, ctx) => {
      const r = await c.query(`delete from product_areas where id = $1`, [id])
      if (!r.rowCount) throw new NotFoundError('Product area not found')
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'area.deleted', entity: 'product_area', entityId: id })
    })
    return { revalidate: ['/settings', '/timeline', '/briefs', '/decisions'], message: 'Product area deleted. Its records were kept as unassigned.' }
  })
}

/** Notifications: delete one, or clear everything already read. */
export async function clearReadNotificationsAction() {
  await tenantTx('viewer', (c, ctx) => c.query(`delete from notifications where user_id = $1 and read_at is not null`, [ctx.user.id]))
  revalidatePath('/', 'layout')
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export async function markNotificationsReadAction() {
  await tenantTx('viewer', (c, ctx) => c.query(`update notifications set read_at = now() where user_id = $1 and read_at is null`, [ctx.user.id]))
  revalidatePath('/', 'layout')
}

// ---------------------------------------------------------------------------
// Admin: members, invitations, connectors, re-index
// ---------------------------------------------------------------------------

export async function inviteMemberAction(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const email = z.string().trim().toLowerCase().email().parse(str(fd, 'email'))
    const role = z.enum(['admin', 'editor', 'viewer']).parse(str(fd, 'role'))
    const token = randomToken(24)
    await tenantTx('admin', async (c, ctx) => {
      assertNotDemo(ctx.user, 'Inviting people')
      await c.query(`insert into invitations (workspace_id, email, role, token_hash, invited_by, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days')`, [ctx.workspace.id, email, role, hashToken(token), ctx.user.id])
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'member.invited', entity: 'invitation', data: { email, role } })
    })
    revalidatePath('/settings')
    return { ok: true, message: `Invitation link (valid 7 days, shown once): ${env().APP_URL}/invite/${token}` }
  } catch (err) {
    return toFormState(err)
  }
}

export async function changeRoleAction(fd: FormData) {
  const role = z.enum(['owner', 'admin', 'editor', 'viewer']).parse(str(fd, 'role')) as Role
  await tenantTx('admin', async (c, ctx) => {
    assertNotDemo(ctx.user, 'Changing roles')
    await c.query(`update memberships set role = $2 where user_id = $1 and workspace_id = $3`, [str(fd, 'userId'), role, ctx.workspace.id])
    await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'member.role_changed', entity: 'membership', entityId: str(fd, 'userId'), data: { role } })
  })
  revalidatePath('/settings')
}

export async function removeMemberAction(fd: FormData) {
  await tenantTx('admin', async (c, ctx) => {
    assertNotDemo(ctx.user, 'Removing members')
    await c.query(`delete from memberships where user_id = $1 and workspace_id = $2`, [str(fd, 'userId'), ctx.workspace.id])
    await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'member.removed', entity: 'membership', entityId: str(fd, 'userId') })
  })
  revalidatePath('/settings')
}

export async function saveConnectorAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const kind = z.enum(['slack', 'gdrive', 'jira', 'linear', 'notion', 'confluence']).parse(str(fd, 'kind'))
    const connector = CONNECTORS[kind]
    const list = (k: string) => str(fd, k).split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    const config = {
      slack: () => ({ channelIds: list('channelIds'), workspaceDomain: str(fd, 'workspaceDomain') || undefined }),
      gdrive: () => ({ folderIds: list('folderIds') }),
      jira: () => ({ baseUrl: str(fd, 'baseUrl'), jql: str(fd, 'jql'), syncTasks: str(fd, 'syncTasks') === 'on' }),
      linear: () => ({ teamKeys: list('teamKeys').map((k) => k.toUpperCase()), syncTasks: str(fd, 'syncTasks') === 'on' }),
      notion: () => ({ query: str(fd, 'query') }),
      confluence: () => ({ baseUrl: str(fd, 'baseUrl'), cql: str(fd, 'cql') || 'type = page' }),
    }[kind]()
    const secret = {
      slack: () => ({ botToken: str(fd, 'botToken') }),
      gdrive: () => ({ refreshToken: str(fd, 'refreshToken') }),
      jira: () => ({ email: str(fd, 'email'), apiToken: str(fd, 'apiToken') }),
      linear: () => ({ apiKey: str(fd, 'apiKey') }),
      notion: () => ({ token: str(fd, 'token') }),
      confluence: () => ({ email: str(fd, 'email'), apiToken: str(fd, 'apiToken') }),
    }[kind]()
    const parsedConfig = connector.configSchema.parse(config)
    const parsedSecret = connector.secretSchema.parse(secret)
    await tenantTx('admin', async (c, ctx) => {
      assertNotDemo(ctx.user, 'Connecting real accounts')
      const r = await c.query<{ id: string }>(
        `insert into connectors (workspace_id, kind, name, config, secret_ciphertext, area_id) values ($1, $2, $3, $4, $5, $6) returning id`,
        [ctx.workspace.id, kind, z.string().trim().min(1).max(120).parse(str(fd, 'name')), parsedConfig, encryptSecret(JSON.stringify(parsedSecret)), str(fd, 'areaId') || null],
      )
      await enqueue(c, ctx.workspace.id, 'connector.sync', { connectorId: r.rows[0]!.id }, { dedupeKey: `sync:${r.rows[0]!.id}`, priority: 70 })
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'connector.created', entity: 'connector', entityId: r.rows[0]!.id, data: { kind } })
    })
    return { revalidate: ['/settings', '/sources/connect'], message: 'Connector saved; first sync queued.' }
  })
}

export async function syncConnectorAction(fd: FormData) {
  const id = str(fd, 'id')
  await tenantTx('admin', (c, ctx) => enqueue(c, ctx.workspace.id, 'connector.sync', { connectorId: id }, { dedupeKey: `sync:${id}`, priority: 70 }))
  revalidatePath('/settings')
}

export async function deleteConnectorAction(fd: FormData) {
  await tenantTx('admin', async (c, ctx) => {
    assertNotDemo(ctx.user, 'Disconnecting sources')
    await c.query(`delete from connectors where id = $1`, [str(fd, 'id')])
    await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'connector.deleted', entity: 'connector', entityId: str(fd, 'id') })
  })
  revalidatePath('/settings')
}

export async function reindexAction(): Promise<FormState> {
  return runAction(async () => {
    const ctx = await requireWorkspace('admin')
    await withTenant(tenantOf(ctx), async (c) => {
      const docs = await c.query<{ id: string }>(`select id from documents`)
      for (const d of docs.rows) await enqueue(c, ctx.workspace.id, 'document.process', { documentId: d.id }, { dedupeKey: `doc:${d.id}`, priority: 60 })
      const decs = await c.query<{ id: string }>(`select id from decisions`)
      for (const d of decs.rows) await enqueue(c, ctx.workspace.id, 'decision.index', { decisionId: d.id }, { dedupeKey: `decision:${d.id}`, priority: 60 })
      const ls = await c.query<{ id: string }>(`select id from learnings where status = 'published'`)
      for (const l of ls.rows) await enqueue(c, ctx.workspace.id, 'learning.index', { learningId: l.id }, { dedupeKey: `learning:${l.id}`, priority: 60 })
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'workspace.reindex', entity: 'workspace', entityId: ctx.workspace.id })
    })
    return { message: 'Re-index queued.' }
  })
}

// ---------------------------------------------------------------------------
// AI dashboard brief
// ---------------------------------------------------------------------------

/** Any member can (re)generate the brief; it only summarises records they can already see. */
export async function refreshWorkspaceSummaryAction(): Promise<{ summary?: StoredSummary; error?: string }> {
  try {
    const summary = await tenantTx('viewer', (c, ctx) => generateWorkspaceSummary(c, ctx.workspace.id))
    return { summary }
  } catch (err) {
    return { error: toFormState(err).error }
  }
}

// ---------------------------------------------------------------------------
// Tasks (native work management)
// ---------------------------------------------------------------------------

function taskInput(fd: FormData) {
  return {
    title: str(fd, 'title'),
    description: str(fd, 'description'),
    status: (str(fd, 'status') || 'todo') as TaskStatus,
    priority: (str(fd, 'priority') || 'medium') as 'medium',
    assigneeId: str(fd, 'assigneeId'),
    dueDate: str(fd, 'dueDate'),
    estimate: str(fd, 'estimate'),
    areaId: str(fd, 'areaId'),
    decisionId: str(fd, 'decisionId'),
    assumptionId: str(fd, 'assumptionId'),
    experimentId: str(fd, 'experimentId'),
    meetingId: str(fd, 'meetingId'),
    cycleId: str(fd, 'cycleId'),
    startDate: str(fd, 'startDate'),
    labels: str(fd, 'labels').split(',').map((l) => l.trim()).filter(Boolean),
  }
}

export async function saveTaskAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id')
    await tenantTx('editor', async (c, ctx) => {
      const taskId = await saveTask(c, actorOf(ctx), taskInput(fd), isUuid(id) ? id : undefined)
      await queuePushIfSynced(c, ctx.workspace.id, taskId)
      const blocked = fd.getAll('blockedBy').map(String).filter(isUuid)
      if (fd.has('blockedByTouched')) await setBlockedBy(c, actorOf(ctx), taskId, blocked)
    })
    return { revalidate: ['/tasks', '/dashboard'], message: isUuid(id) ? 'Task updated' : 'Task created' }
  })
}

export async function moveTaskAction(id: string, status: TaskStatus, position: number): Promise<{ error?: string }> {
  try {
    await tenantTx('editor', async (c, ctx) => {
      await moveTask(c, actorOf(ctx), id, status, position)
      await queuePushIfSynced(c, ctx.workspace.id, id)
    })
    revalidatePath('/tasks')
    return {}
  } catch (err) {
    return { error: toFormState(err).error }
  }
}

export async function deleteTaskAction(fd: FormData) {
  const id = str(fd, 'id')
  if (!isUuid(id)) return
  await tenantTx('editor', (c) => c.query(`delete from tasks where id = $1`, [id]))
  revalidatePath('/tasks')
}

// ---------------------------------------------------------------------------
// Shareable read-only links
// ---------------------------------------------------------------------------

export async function createShareLinkAction(target: ShareTarget, targetId: string | null, expiresInDays: number | null): Promise<{ url?: string; error?: string }> {
  try {
    const t = z.enum(['decision', 'assumption', 'brief', 'learning', 'timeline']).parse(target)
    const id = t === 'timeline' ? null : z.string().uuid().parse(targetId)
    const days = expiresInDays === null ? null : z.number().int().min(1).max(365).parse(expiresInDays)
    const token = await tenantTx('editor', (c, ctx) => createShareLink(c, actorOf(ctx), t, id, days))
    revalidatePath('/settings')
    return { url: `${env().APP_URL}/share/${token}` }
  } catch (err) {
    return { error: err instanceof Error && /published|not found/i.test(err.message) ? err.message : toFormState(err).error }
  }
}

export async function revokeShareLinkAction(fd: FormData) {
  const id = str(fd, 'id')
  if (!isUuid(id)) return
  await tenantTx('editor', (c, ctx) => revokeShareLink(c, actorOf(ctx), id))
  revalidatePath('/settings')
}

// ---------------------------------------------------------------------------
// Meetings (live capture)
// ---------------------------------------------------------------------------

export async function startMeetingAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const title = z.string().trim().min(2).max(200).parse(str(fd, 'title'))
    let transcript = str(fd, 'transcript')
    const file = fd.get('file')
    if (file instanceof File && file.name && file.name !== 'undefined' && file.size === 0) throw new z.ZodError([{ code: 'custom', path: ['file'], message: `“${file.name}” is empty. Choose a file with some content.`, input: undefined }])
    if (file instanceof File && file.size > 0) {
      const x = await extractFile(file).catch((err) => {
        throw new z.ZodError([{ code: 'custom', path: ['file'], message: err instanceof FileError ? err.message : 'Could not read that file', input: undefined }])
      })
      if (x.kind !== 'text') throw new z.ZodError([{ code: 'custom', path: ['file'], message: 'Upload a transcript (text, Word, PDF or VTT/SRT as text), not an image.', input: undefined }])
      transcript = [transcript, x.text].filter(Boolean).join('\n')
    }
    const id = await tenantTx('editor', (c, ctx) =>
      startMeeting(c, actorOf(ctx), { title, attendees: str(fd, 'attendees').split(',').map((a) => a.trim()).filter(Boolean), areaId: isUuid(str(fd, 'areaId')) ? str(fd, 'areaId') : null, transcript }),
    )
    return { redirectTo: `/meetings/${id}` }
  })
}

export async function appendTranscriptAction(id: string, chunk: string): Promise<{ error?: string }> {
  try {
    if (!isUuid(id)) return { error: 'Bad meeting' }
    await tenantTx('editor', (c) => appendTranscript(c, id, String(chunk)))
    return {}
  } catch (err) {
    return { error: toFormState(err).error }
  }
}

export async function saveTranscriptAction(id: string, transcript: string): Promise<{ error?: string }> {
  try {
    if (!isUuid(id)) return { error: 'Bad meeting' }
    await tenantTx('editor', (c) => saveTranscript(c, id, String(transcript)))
    return {}
  } catch (err) {
    return { error: toFormState(err).error }
  }
}

export async function endMeetingAction(id: string): Promise<{ error?: string }> {
  try {
    if (!isUuid(id)) return { error: 'Bad meeting' }
    await tenantTx('editor', (c, ctx) => endMeeting(c, actorOf(ctx), id))
    revalidatePath(`/meetings/${id}`)
    revalidatePath('/meetings')
    return {}
  } catch (err) {
    return { error: err instanceof Error && /too short|not found/i.test(err.message) ? err.message : toFormState(err).error }
  }
}

/** Accept one extracted proposal: creates a real decision, assumption or task (a human action). */
export async function acceptProposalAction(meetingId: string, kind: 'decision' | 'assumption' | 'action', index: number): Promise<{ error?: string; href?: string }> {
  try {
    if (!isUuid(meetingId)) return { error: 'Bad meeting' }
    const href = await tenantTx('editor', async (c, ctx) => {
      const m = await getMeeting(c, meetingId)
      if (!m || !('decisions' in m.extracted)) throw new NotFoundError('Nothing to accept')
      const ex = m.extracted
      const key = `${kind}:${index}`
      if (ex.accepted?.[key]) throw new NotFoundError('Already added')
      const a = actorOf(ctx)
      let id: string
      let path: string
      if (kind === 'decision') {
        const d = ex.decisions[index]
        if (!d) throw new NotFoundError('Proposal not found')
        id = await saveDecision(c, a, { title: d.title, context: `From meeting "${m.title}": "${d.quote}"`, choice: d.choice, rationale: d.rationale, decidedAt: (m.ended_at ?? m.started_at).slice(0, 10), areaId: m.area_id, ownerId: ctx.user.id })
        if (m.document_id) await linkEvidence(c, a, { target: 'decision', targetId: id, documentId: m.document_id, stance: 'supports', note: 'Meeting transcript' })
        path = `/decisions/${id}`
      } else if (kind === 'assumption') {
        const s = ex.assumptions[index]
        if (!s) throw new NotFoundError('Proposal not found')
        id = await saveAssumption(c, a, { statement: s.statement, confidence: 0.6, reviewDate: new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10), areaId: m.area_id, ownerId: ctx.user.id })
        path = `/assumptions/${id}`
      } else {
        const t = ex.actionItems[index]
        if (!t) throw new NotFoundError('Proposal not found')
        const members = await c.query<{ id: string; name: string }>(`select u.id, u.name from memberships mm join users u on u.id = mm.user_id`)
        const owner = t.owner ? members.rows.find((u) => u.name.toLowerCase().startsWith(t.owner.toLowerCase().split(' ')[0]!)) : undefined
        id = await saveTask(c, a, { title: t.title, description: `From meeting "${m.title}": "${t.quote}"${t.due ? `\nDue (as said): ${t.due}` : ''}`, status: 'todo', assigneeId: owner?.id ?? null, areaId: m.area_id, meetingId })
        path = `/tasks?open=${id}`
      }
      await markAccepted(c, meetingId, key, id)
      return path
    })
    revalidatePath(`/meetings/${meetingId}`)
    return { href }
  } catch (err) {
    return { error: err instanceof NotFoundError ? err.message : toFormState(err).error }
  }
}

// ---------------------------------------------------------------------------
// Cycles (sprints) and roadmap scheduling
// ---------------------------------------------------------------------------

export async function saveCycleAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const id = str(fd, 'id')
    await tenantTx('editor', (c, ctx) => saveCycle(c, actorOf(ctx), { name: str(fd, 'name'), goal: str(fd, 'goal'), startDate: str(fd, 'startDate'), endDate: str(fd, 'endDate'), capacity: str(fd, 'capacity') }, isUuid(id) ? id : undefined))
    return { revalidate: ['/tasks', '/cycles'], message: isUuid(id) ? 'Cycle updated' : 'Cycle created' }
  })
}

export async function startCycleAction(fd: FormData) {
  const id = str(fd, 'id')
  if (!isUuid(id)) return
  await tenantTx('editor', (c, ctx) => startCycle(c, actorOf(ctx), id))
  revalidatePath('/cycles')
}

export async function completeCycleAction(fd: FormData) {
  const id = str(fd, 'id')
  const to = str(fd, 'rollTo')
  if (!isUuid(id)) return
  await tenantTx('editor', (c, ctx) => completeCycle(c, actorOf(ctx), id, isUuid(to) ? to : null))
  revalidatePath('/cycles')
}

export async function assignToCycleAction(taskIds: string[], cycleId: string | null): Promise<{ error?: string }> {
  try {
    const ids = z.array(z.string().uuid()).max(500).parse(taskIds)
    await tenantTx('editor', (c) => assignToCycle(c, ids, cycleId && isUuid(cycleId) ? cycleId : null))
    revalidatePath('/cycles')
    revalidatePath('/tasks')
    return {}
  } catch (err) {
    return { error: toFormState(err).error }
  }
}

export async function scheduleTaskAction(id: string, start: string | null, due: string | null): Promise<{ error?: string }> {
  try {
    await tenantTx('editor', (c, ctx) => scheduleTask(c, actorOf(ctx), id, start, due))
    revalidatePath('/timeline')
    return {}
  } catch (err) {
    return { error: err instanceof Error && /before|not found/i.test(err.message) ? err.message : toFormState(err).error }
  }
}

/** Experiments can be rescheduled on the roadmap too. */
export async function scheduleExperimentAction(id: string, start: string, end: string): Promise<{ error?: string }> {
  try {
    const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
    const s = d.parse(start)
    const e = d.parse(end)
    if (s > e) return { error: 'Start must be before the end date' }
    await tenantTx('editor', async (c, ctx) => {
      const r = await c.query(`update experiments set start_date = $2, end_date = $3 where id = $1`, [z.string().uuid().parse(id), s, e])
      if (!r.rowCount) throw new NotFoundError('Experiment not found')
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'experiment.rescheduled', entity: 'experiment', entityId: id, data: { start: s, end: e } })
    })
    revalidatePath('/timeline')
    return {}
  } catch (err) {
    return { error: toFormState(err).error }
  }
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

export async function listCommentsAction(target: CommentTarget, id: string) {
  if (!isUuid(id)) return []
  return tenantTx('viewer', (c) => listComments(c, z.enum(['task', 'decision', 'assumption']).parse(target), id))
}

/** Any member, including read-only viewers, can comment. */
export async function addCommentAction(target: CommentTarget, id: string, body: string): Promise<{ error?: string }> {
  try {
    if (!isUuid(id)) return { error: 'Bad record' }
    await tenantTx('viewer', (c, ctx) => addComment(c, actorOf(ctx), z.enum(['task', 'decision', 'assumption']).parse(target), id, String(body)))
    return {}
  } catch (err) {
    return { error: err instanceof Error && /Write something|not found/i.test(err.message) ? err.message : toFormState(err).error }
  }
}

export async function deleteCommentAction(id: string): Promise<{ error?: string }> {
  try {
    if (!isUuid(id)) return { error: 'Bad comment' }
    await tenantTx('viewer', (c) => deleteComment(c, id))
    return {}
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not delete' }
  }
}
