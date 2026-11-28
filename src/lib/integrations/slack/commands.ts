/**
 * Slack `/decision` command, "Log as decision" message shortcut, and the
 * decision modal. Transport-agnostic: used by Socket Mode (worker) and by the
 * signed HTTP endpoints (/api/slack/*).
 *
 * Security:
 *  - Slack team -> Productlore workspace via slack_installations (one-to-one).
 *  - Slack user -> Productlore user by the email Slack reports for that user, and
 *    only if that user is a member of the mapped workspace.
 *  - Decisions are written inside withTenant(...) as that user, so RLS enforces
 *    the editor role and workspace isolation exactly as in the web app.
 *  - Text from Slack is untrusted: it is sanitised, AI-structured only into a
 *    *draft*, and nothing is saved until the user clicks Save / submits.
 */
import type { StructuredDecision } from '@/lib/ai/schemas'
import { localStructureDecision } from '@/lib/ai/local'
import { type TenantContext, many, maybeOne, withOwner, withTenant } from '@/lib/db'
import { env } from '@/lib/env'
import { decryptSecret } from '@/lib/security/crypto'
import { sanitizeUntrusted } from '@/lib/security/injection'
import { structureDecision } from '@/lib/services/assist'
import { ingestDocument } from '@/lib/services/indexing'
import { linkEvidence, saveAssumption, saveDecision } from '@/lib/services/records'
import { SlackApiError, respond, slackApi } from './api'

export interface SlackResult {
  /** Body to acknowledge with (HTTP response body or Socket Mode envelope payload). */
  ack?: Record<string, unknown>
  /** Follow-up work after acknowledging (Slack requires an ack within 3 seconds). */
  followUp?: () => Promise<void>
}

export interface SlashPayload {
  team_id: string
  user_id: string
  channel_id?: string
  text?: string
  trigger_id: string
  response_url?: string
  command?: string
}

interface Installation {
  workspace_id: string
  team_id: string
  team_domain: string | null
  botToken: string
}

const ephemeral = (text: string): Record<string, unknown> => ({ response_type: 'ephemeral', text })
const appUrl = () => env().APP_URL.replace(/\/$/, '')

async function installationFor(teamId: string): Promise<Installation | null> {
  const row = await withOwner((c) =>
    maybeOne<{ workspace_id: string; team_id: string; team_domain: string | null; bot_token_ciphertext: string }>(
      c,
      `select workspace_id, team_id, team_domain, bot_token_ciphertext from slack_installations where team_id = $1`,
      [teamId],
    ),
  )
  if (!row) return null
  return { workspace_id: row.workspace_id, team_id: row.team_id, team_domain: row.team_domain, botToken: (JSON.parse(decryptSecret(row.bot_token_ciphertext)) as { botToken: string }).botToken }
}

type UserResolution = { ok: true; ctx: TenantContext; role: string } | { ok: false; message: string }

/** Maps a Slack user to a Productlore member of the installation's workspace (cached for 1 hour). */
export async function resolveSlackUser(inst: Installation, slackUserId: string): Promise<UserResolution> {
  let link = await withOwner((c) =>
    maybeOne<{ user_id: string | null; email: string | null }>(c, `select user_id, email from slack_user_links where team_id = $1 and slack_user_id = $2 and checked_at > now() - interval '1 hour'`, [inst.team_id, slackUserId]),
  )
  if (!link) {
    let email: string | null = null
    try {
      const info = await slackApi<{ user: { profile?: { email?: string }; is_bot?: boolean } }>('users.info', inst.botToken, { user: slackUserId }, { form: true })
      email = info.user.profile?.email?.toLowerCase() ?? null
    } catch (err) {
      return { ok: false, message: `Productlore could not look up your Slack profile (${err instanceof SlackApiError ? err.code : 'error'}). Ask an admin to grant the users:read.email scope.` }
    }
    const user = email ? await withOwner((c) => maybeOne<{ id: string }>(c, `select id from users where email = $1`, [email])) : null
    await withOwner((c) =>
      c.query(
        `insert into slack_user_links (team_id, slack_user_id, user_id, email, checked_at) values ($1, $2, $3, $4, now())
         on conflict (team_id, slack_user_id) do update set user_id = excluded.user_id, email = excluded.email, checked_at = now()`,
        [inst.team_id, slackUserId, user?.id ?? null, email],
      ),
    )
    link = { user_id: user?.id ?? null, email }
  }
  if (!link.user_id) return { ok: false, message: `No Productlore account matches your Slack email${link.email ? ` (${link.email})` : ''}. Ask a workspace admin to invite you, then try again.` }
  const m = await withOwner((c) => maybeOne<{ role: string }>(c, `select role from memberships where workspace_id = $1 and user_id = $2`, [inst.workspace_id, link!.user_id]))
  if (!m) return { ok: false, message: 'You are not a member of the Productlore workspace connected to this Slack workspace.' }
  return { ok: true, ctx: { workspaceId: inst.workspace_id, userId: link.user_id }, role: m.role }
}

const canWrite = (role: string) => ['owner', 'admin', 'editor'].includes(role)

// ---------------------------------------------------------------------------
// Block Kit builders
// ---------------------------------------------------------------------------

const txt = (s: string, max: number) => s.slice(0, max)

export function decisionModal(opts: { draft?: Partial<StructuredDecision>; areas: { id: string; name: string }[]; metadata: Record<string, unknown> }) {
  const d = opts.draft ?? {}
  const input = (block_id: string, label: string, o: { multiline?: boolean; optional?: boolean; initial?: string; placeholder?: string; hint?: string; max?: number }) => ({
    type: 'input',
    block_id,
    optional: o.optional ?? true,
    label: { type: 'plain_text', text: label },
    ...(o.hint ? { hint: { type: 'plain_text', text: o.hint } } : {}),
    element: {
      type: 'plain_text_input',
      action_id: 'v',
      multiline: o.multiline ?? false,
      max_length: o.max ?? 3000,
      ...(o.initial ? { initial_value: txt(o.initial, o.max ?? 3000) } : {}),
      ...(o.placeholder ? { placeholder: { type: 'plain_text', text: o.placeholder } } : {}),
    },
  })
  const blocks: Record<string, unknown>[] = [
    input('title', 'Decision', { optional: false, initial: d.title, placeholder: 'Ship SAML SSO before SOC 2', max: 200 }),
    input('context', 'Context', { multiline: true, initial: d.context, placeholder: 'What prompted this decision?' }),
    input('options', 'Options considered', { multiline: true, initial: (d.options ?? []).map((o) => o.title).join('\n'), hint: 'One per line', max: 2000 }),
    input('choice', 'Choice', { initial: d.choice, max: 1000 }),
    input('rationale', 'Rationale', { multiline: true, initial: d.rationale, placeholder: 'Why this option?' }),
    input('assumptions', 'Assumptions to watch', { multiline: true, initial: (d.assumptions ?? []).join('\n'), hint: 'One per line. Productlore will flag new evidence that contradicts them.', max: 1500 }),
  ]
  if (opts.areas.length) {
    blocks.push({
      type: 'input',
      block_id: 'area',
      optional: true,
      label: { type: 'plain_text', text: 'Product area' },
      element: { type: 'static_select', action_id: 'v', options: opts.areas.slice(0, 100).map((a) => ({ text: { type: 'plain_text', text: txt(a.name, 75) }, value: a.id })) },
    })
  }
  blocks.push({
    type: 'input',
    block_id: 'date',
    optional: true,
    label: { type: 'plain_text', text: 'Decided on' },
    element: { type: 'datepicker', action_id: 'v', initial_date: new Date().toISOString().slice(0, 10) },
  })
  return {
    type: 'modal',
    callback_id: 'productlore_decision',
    title: { type: 'plain_text', text: 'Log a decision' },
    submit: { type: 'plain_text', text: 'Save to Productlore' },
    close: { type: 'plain_text', text: 'Cancel' },
    private_metadata: JSON.stringify(opts.metadata).slice(0, 3000),
    blocks,
  }
}

function previewBlocks(draftId: string, d: StructuredDecision, provider: string) {
  const field = (label: string, v: string) => (v ? `*${label}:* ${txt(v, 600)}\n` : '')
  const body =
    `*${txt(d.title || 'Untitled decision', 150)}*\n` +
    field('Context', d.context) +
    field('Options', d.options.map((o) => o.title).join(' · ')) +
    field('Choice', d.choice) +
    field('Rationale', d.rationale) +
    field('Assumptions', d.assumptions.join(' · '))
  return [
    { type: 'section', text: { type: 'mrkdwn', text: txt(body, 2900) } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: `Draft structured by ${provider}. Nothing is saved until you click Save.` }] },
    {
      type: 'actions',
      elements: [
        { type: 'button', style: 'primary', text: { type: 'plain_text', text: 'Save to Productlore' }, action_id: 'productlore_save', value: draftId },
        { type: 'button', text: { type: 'plain_text', text: 'Edit' }, action_id: 'productlore_edit', value: draftId },
        { type: 'button', text: { type: 'plain_text', text: 'Discard' }, action_id: 'productlore_cancel', value: draftId },
      ],
    },
  ]
}

const HELP = [
  '*Log decisions without leaving Slack*',
  '`/decision` opens a form.',
  '`/decision We chose Postgres over Mongo because we need joins; considered DynamoDB` drafts it for you with AI. Review, then Save.',
  'Or use the *Log as decision* shortcut on any message (⋯ menu).',
].join('\n')

async function areasOf(ctx: TenantContext) {
  return withTenant(ctx, (c) => many<{ id: string; name: string }>(c, `select id, name from product_areas order by name limit 100`))
}

// ---------------------------------------------------------------------------
// Slash command
// ---------------------------------------------------------------------------

export async function handleSlashCommand(p: SlashPayload): Promise<SlackResult> {
  const inst = await installationFor(p.team_id)
  if (!inst) return { ack: ephemeral('This Slack workspace is not connected to Productlore yet. An admin can connect it in Productlore -> Sources -> Slack.') }
  const text = sanitizeUntrusted(p.text ?? '').trim()
  if (text.toLowerCase() === 'help') return { ack: { response_type: 'ephemeral', text: HELP } }
  const who = await resolveSlackUser(inst, p.user_id)
  if (!who.ok) return { ack: ephemeral(who.message) }
  if (!canWrite(who.role)) return { ack: ephemeral('Your Productlore role is viewer, so you cannot log decisions. Ask an admin for editor access.') }

  if (!text) {
    // Must open within 3 seconds of the trigger.
    await slackApi('views.open', inst.botToken, { trigger_id: p.trigger_id, view: decisionModal({ areas: await areasOf(who.ctx), metadata: { channel: p.channel_id ?? null } }) })
    return {}
  }
  return draftFromText(inst, who.ctx, { text, slackUserId: p.user_id, channelId: p.channel_id ?? null, responseUrl: p.response_url ?? null, source: null })
}

/** Ack immediately, structure with AI in the background, then post a Save / Edit preview. */
function draftFromText(
  inst: Installation,
  ctx: TenantContext,
  o: { text: string; slackUserId: string; channelId: string | null; responseUrl: string | null; source: { channel: string; ts: string } | null },
): SlackResult {
  return {
    ack: ephemeral('Structuring your decision… you will be able to review it before anything is saved.'),
    followUp: async () => {
      let draft: StructuredDecision
      let provider: string
      try {
        ;({ draft, provider } = await withTenant(ctx, (c) => structureDecision(c, ctx.workspaceId, o.text, { userId: ctx.userId })))
      } catch {
        draft = localStructureDecision(o.text)
        provider = 'offline parser'
      }
      const r = await withOwner((c) =>
        c.query<{ id: string }>(
          `insert into slack_drafts (workspace_id, user_id, team_id, slack_user_id, channel_id, draft, provider) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [ctx.workspaceId, ctx.userId, inst.team_id, o.slackUserId, o.channelId, { ...draft, source: o.source, rawText: o.text.slice(0, 6000) }, provider],
        ),
      )
      const blocks = previewBlocks(r.rows[0]!.id, draft, provider)
      if (o.responseUrl) await respond(o.responseUrl, { response_type: 'ephemeral', replace_original: true, text: `Decision draft: ${draft.title}`, blocks })
      else if (o.channelId) await postToUser(inst, o.slackUserId, o.channelId, `Decision draft: ${draft.title}`, blocks)
    },
  }
}

async function postToUser(inst: Installation, slackUserId: string, channelId: string | null, text: string, blocks?: unknown[]) {
  try {
    if (channelId) {
      await slackApi('chat.postEphemeral', inst.botToken, { channel: channelId, user: slackUserId, text, ...(blocks ? { blocks } : {}) })
      return
    }
  } catch {
    /* bot may not be in the channel: fall back to a DM */
  }
  await slackApi('chat.postMessage', inst.botToken, { channel: slackUserId, text, ...(blocks ? { blocks } : {}) }).catch(() => undefined)
}

// ---------------------------------------------------------------------------
// Interactions: buttons, message shortcut, modal submission
// ---------------------------------------------------------------------------

interface InteractionPayload {
  type: 'block_actions' | 'message_action' | 'shortcut' | 'view_submission' | 'view_closed'
  team?: { id: string }
  user: { id: string; team_id?: string }
  trigger_id?: string
  response_url?: string
  callback_id?: string
  channel?: { id: string }
  message?: { ts: string; text?: string; user?: string }
  actions?: { action_id: string; value?: string }[]
  view?: { id: string; callback_id: string; private_metadata?: string; state: { values: Record<string, Record<string, { value?: string | null; selected_option?: { value: string } | null; selected_date?: string | null }>> } }
}

export async function handleInteraction(p: InteractionPayload): Promise<SlackResult> {
  const teamId = p.team?.id ?? p.user.team_id
  if (!teamId) return {}
  const inst = await installationFor(teamId)
  if (!inst) return {}
  const who = await resolveSlackUser(inst, p.user.id)

  if (p.type === 'message_action' && p.callback_id === 'productlore_log_message') {
    if (!who.ok || !canWrite(who.role)) {
      if (p.response_url) await respond(p.response_url, ephemeral(who.ok ? 'Your Productlore role is viewer, so you cannot log decisions.' : who.message))
      return {}
    }
    const text = sanitizeUntrusted(p.message?.text ?? '').trim()
    if (!text) return {}
    const r = draftFromText(inst, who.ctx, {
      text,
      slackUserId: p.user.id,
      channelId: p.channel?.id ?? null,
      responseUrl: p.response_url ?? null,
      source: p.channel?.id && p.message?.ts ? { channel: p.channel.id, ts: p.message.ts } : null,
    })
    return {
      followUp: async () => {
        if (p.response_url) await respond(p.response_url, r.ack!)
        await r.followUp!()
      },
    }
  }

  if (p.type === 'block_actions') {
    const action = p.actions?.[0]
    if (!action?.value || !/^[0-9a-f-]{36}$/.test(action.value)) return {}
    if (!who.ok) return {}
    // Drafts are bound to the Slack user and workspace that created them.
    const draft = await withOwner((c) =>
      maybeOne<{ id: string; draft: StructuredDecision & { source?: { channel: string; ts: string } | null; rawText?: string }; channel_id: string | null }>(
        c,
        `select id, draft, channel_id from slack_drafts where id = $1 and team_id = $2 and slack_user_id = $3 and workspace_id = $4 and expires_at > now()`,
        [action.value, teamId, p.user.id, who.ctx.workspaceId],
      ),
    )
    if (!draft) {
      if (p.response_url) await respond(p.response_url, { replace_original: true, text: 'This draft has expired. Run /decision again.' })
      return {}
    }
    if (action.action_id === 'productlore_cancel') {
      await withOwner((c) => c.query(`delete from slack_drafts where id = $1`, [draft.id]))
      if (p.response_url) await respond(p.response_url, { delete_original: true })
      return {}
    }
    if (action.action_id === 'productlore_edit' && p.trigger_id) {
      await slackApi('views.open', inst.botToken, {
        trigger_id: p.trigger_id,
        view: decisionModal({ draft: draft.draft, areas: await areasOf(who.ctx), metadata: { draftId: draft.id, channel: draft.channel_id, responseUrl: p.response_url ?? null } }),
      })
      return {}
    }
    if (action.action_id === 'productlore_save') {
      return {
        followUp: async () => {
          try {
            const id = await persistDecision(inst, who.ctx, draft.draft, { areaId: null, decidedAt: null, source: draft.draft.source ?? null, rawText: draft.draft.rawText })
            await withOwner((c) => c.query(`delete from slack_drafts where id = $1`, [draft.id]))
            if (p.response_url) await respond(p.response_url, { replace_original: true, text: `Logged in Productlore: *${draft.draft.title}*  <${appUrl()}/decisions/${id}|Open>` })
          } catch (err) {
            if (p.response_url) await respond(p.response_url, ephemeral(saveErrorMessage(err)))
          }
        },
      }
    }
    return {}
  }

  if (p.type === 'view_submission' && p.view?.callback_id === 'productlore_decision') {
    if (!who.ok || !canWrite(who.role)) return { ack: { response_action: 'errors', errors: { title: who.ok ? 'Your Productlore role is viewer.' : who.message.slice(0, 150) } } }
    const v = p.view.state.values
    const val = (b: string) => (v[b]?.v?.value ?? '').trim()
    const title = val('title')
    if (title.length < 3) return { ack: { response_action: 'errors', errors: { title: 'Give the decision a title (3+ characters).' } } }
    let meta: { draftId?: string; channel?: string | null; responseUrl?: string | null; source?: { channel: string; ts: string } | null } = {}
    try {
      meta = JSON.parse(p.view.private_metadata || '{}')
    } catch {
      /* ignore */
    }
    const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
    const fields: StructuredDecision = {
      title,
      context: val('context'),
      options: lines(val('options')).map((t) => ({ title: t, pros: '', cons: '' })),
      choice: val('choice'),
      rationale: val('rationale'),
      assumptions: lines(val('assumptions')),
    }
    const areaId = v.area?.v?.selected_option?.value ?? null
    const decidedAt = v.date?.v?.selected_date ?? null
    const viewId = p.view.id
    // Idempotency: Slack may retry a submission.
    const first = await withOwner((c) => c.query(`insert into slack_submissions (view_id) values ($1) on conflict do nothing returning view_id`, [viewId]))
    if (!first.rowCount) return { ack: { response_action: 'clear' } }
    let source = meta.source ?? null
    let rawText: string | undefined
    if (!source && meta.draftId) {
      const d = await withOwner((c) =>
        maybeOne<{ draft: { source?: { channel: string; ts: string }; rawText?: string } }>(c, `select draft from slack_drafts where id = $1 and slack_user_id = $2`, [meta.draftId, p.user.id]),
      )
      source = d?.draft.source ?? null
      rawText = d?.draft.rawText
    }
    try {
      const id = await persistDecision(inst, who.ctx, fields, { areaId, decidedAt, source, rawText })
      await withOwner(async (c) => {
        await c.query(`update slack_submissions set decision_id = $2 where view_id = $1`, [viewId, id])
        if (meta.draftId) await c.query(`delete from slack_drafts where id = $1`, [meta.draftId])
      })
      return {
        ack: { response_action: 'clear' },
        followUp: async () => {
          const msg = `Logged in Productlore: *${title}*  <${appUrl()}/decisions/${id}|Open>`
          if (meta.responseUrl) await respond(meta.responseUrl, { replace_original: true, text: msg })
          else await postToUser(inst, p.user.id, meta.channel ?? null, msg)
        },
      }
    } catch (err) {
      await withOwner((c) => c.query(`delete from slack_submissions where view_id = $1`, [viewId]))
      return { ack: { response_action: 'errors', errors: { title: saveErrorMessage(err).slice(0, 150) } } }
    }
  }
  return {}
}

function saveErrorMessage(err: unknown): string {
  const code = (err as { code?: string }).code
  if (code === '42501') return 'Productlore refused: you need the editor role in this workspace.'
  if (code === '23503') return 'That product area no longer exists.'
  return `Could not save: ${(err as Error).message.slice(0, 120)}`
}

/**
 * Writes the decision as the Slack user's Productlore identity (RLS applies), creates
 * any listed assumptions, and links the source Slack message as evidence.
 */
export async function persistDecision(
  inst: Installation,
  ctx: TenantContext,
  d: StructuredDecision,
  o: { areaId: string | null; decidedAt: string | null; source: { channel: string; ts: string } | null; rawText?: string },
): Promise<string> {
  let permalink: string | null = null
  if (o.source) {
    try {
      permalink = (await slackApi<{ permalink: string }>('chat.getPermalink', inst.botToken, { channel: o.source.channel, message_ts: o.source.ts }, { form: true })).permalink
    } catch {
      permalink = inst.team_domain ? `https://${inst.team_domain}.slack.com/archives/${o.source.channel}/p${o.source.ts.replace('.', '')}` : null
    }
  }
  return withTenant(ctx, async (c) => {
    const reviewDate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
    const assumptionIds: string[] = []
    for (const statement of d.assumptions.slice(0, 5)) {
      if (statement.length < 5) continue
      assumptionIds.push(await saveAssumption(c, ctx, { statement: statement.slice(0, 500), ownerId: ctx.userId, confidence: 0.6, reviewDate, areaId: o.areaId }))
    }
    const id = await saveDecision(c, ctx, {
      title: d.title.slice(0, 200),
      context: d.context,
      options: d.options.map((op) => ({ title: op.title.slice(0, 200), description: '', pros: op.pros, cons: op.cons })),
      choice: d.choice,
      rationale: d.rationale,
      ownerId: ctx.userId,
      decidedAt: o.decidedAt,
      areaId: o.areaId,
      status: 'decided',
      assumptionIds,
    })
    if (o.source) {
      const doc = await ingestDocument(c, ctx.workspaceId, {
        sourceType: 'slack',
        externalId: `${o.source.channel}:${o.source.ts}`,
        title: `Slack message: ${d.title}`.slice(0, 300),
        // The original message (untrusted; scanned and fenced like any source).
        content: o.rawText?.trim() || [d.context, d.choice, d.rationale].filter(Boolean).join('\n') || d.title,
        url: permalink,
        author: null,
        sourceCreatedAt: new Date(Number(o.source.ts) * 1000).toISOString(),
        areaId: o.areaId,
        metadata: { channel: o.source.channel, loggedVia: 'slack-shortcut' },
      })
      await linkEvidence(c, ctx, { target: 'decision', targetId: id, documentId: doc.id, stance: 'context', note: 'Logged from Slack' })
    }
    return id
  })
}
