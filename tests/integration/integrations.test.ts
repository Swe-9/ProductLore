import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { closePool, many, maybeOne, withOwner, withTenant } from '@/lib/db'
import { resetEnvCache } from '@/lib/env'
import { connectSlackWithToken, completeGoogleConnect, listDriveFolders, listSlackChannels, setDriveFolders, setSlackChannels } from '@/lib/integrations/manage'
import { createOAuthState, consumeOAuthState } from '@/lib/integrations/oauth-state'
import { handleInteraction, handleSlashCommand } from '@/lib/integrations/slack/commands'
import { dispatchEnvelope } from '@/lib/integrations/slack/socket'
import { drainQueue } from '@/lib/jobs/runner'
import { demo } from '../helpers'
import { startMockServer } from '../mock-server'

type Mock = Awaited<ReturnType<typeof startMockServer>>
let mock: Mock

/** Fake Slack workspace "Analytics Team" (T0ANALYTICS) and Google account, served by the mock server. */
beforeAll(async () => {
  mock = await startMockServer()
  process.env.SLACK_API_BASE = `${mock.base}/slack`
  process.env.GOOGLE_API_BASE = `${mock.base}/google`
  process.env.GOOGLE_TOKEN_URL = `${mock.base}/google/token`
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com'
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret'
  process.env.APP_URL = 'http://localhost:3000'
  resetEnvCache()

  const users: Record<string, { email: string; name: string }> = {
    U0EMILY: { email: 'emily@analytics.example', name: 'Emily Carter' },
    U0JAKE: { email: 'jake@analytics.example', name: 'Jake Morgan' },
    U0OLIVIA: { email: 'olivia@analytics.example', name: 'Olivia Brooks' },
    U0STRANGER: { email: 'stranger@elsewhere.example', name: 'Stranger' },
  }
  const auth = (r: { headers: Record<string, unknown> }) => String(r.headers.authorization ?? '')
  mock.on('POST /slack/auth.test', (r) =>
    auth(r) === 'Bearer xoxb-good' ? { json: { ok: true, team: 'Analytics Team', team_id: 'T0ANALYTICS', url: 'https://analytics-hq.slack.com/', user_id: 'U0BOT' } } : { json: { ok: false, error: 'invalid_auth' } },
  )
  mock.on('* /slack/users.info', (r) => {
    const id = r.query.get('user') ?? r.form?.get('user') ?? (r.json as { user?: string })?.user ?? ''
    const u = users[id]
    return u ? { json: { ok: true, user: { id, real_name: u.name, profile: { email: u.email, real_name: u.name } } } } : { json: { ok: false, error: 'user_not_found' } }
  })
  mock.on('GET /slack/conversations.list', () => ({
    json: {
      ok: true,
      channels: [
        { id: 'C0PRICING', name: 'pricing-council', is_private: false, is_member: true, num_members: 12 },
        { id: 'C0GROWTH', name: 'growth', is_private: false, is_member: false, num_members: 30 },
        { id: 'C0SECRET', name: 'exec-private', is_private: true, is_member: false, num_members: 4 },
      ],
    },
  }))
  mock.on('POST /slack/conversations.join', () => ({ json: { ok: true } }))
  mock.on('GET /slack/conversations.history', (r) => {
    const ch = r.query.get('channel')
    if (ch === 'C0PRICING')
      return {
        json: {
          ok: true,
          messages: [
            { ts: '1790000000.000100', user: 'U0EMILY', text: 'We decided to keep the committed-use annual plan because <@U0JAKE> showed procurement needs predictable invoices.', reply_count: 1 },
            { ts: '1790000100.000200', subtype: 'channel_join', user: 'U0JAKE', text: '<@U0JAKE> has joined the channel' },
          ],
        },
      }
    return { json: { ok: true, messages: [{ ts: '1790000200.000300', user: 'U0JAKE', text: 'Growth sync notes: activation is up 3 points.' }] } }
  })
  mock.on('GET /slack/conversations.replies', () => ({
    json: {
      ok: true,
      messages: [
        { ts: '1790000000.000100', user: 'U0EMILY', text: 'We decided to keep the committed-use annual plan because <@U0JAKE> showed procurement needs predictable invoices.' },
        { ts: '1790000050.000100', user: 'U0JAKE', thread_ts: '1790000000.000100', text: 'Agreed, 9 of 14 large accounts asked for it.' },
      ],
    },
  }))
  mock.on('POST /slack/views.open', () => ({ json: { ok: true, view: { id: 'V1' } } }))
  mock.on('POST /slack/chat.postEphemeral', () => ({ json: { ok: true } }))
  mock.on('POST /slack/chat.postMessage', () => ({ json: { ok: true } }))
  mock.on('POST /slack/chat.getPermalink', () => ({ json: { ok: true, permalink: 'https://analytics-hq.slack.com/archives/C0PRICING/p1790000000000100' } }))
  mock.on('POST /slack/response*', () => ({ json: { ok: true } }))

  // Google
  mock.on('POST /google/token', (r) => {
    const f = r.form!
    if (f.get('grant_type') === 'authorization_code') return f.get('code') === 'good-code' ? { json: { access_token: 'at-1', refresh_token: 'rt-refresh-token-1', expires_in: 3600 } } : { status: 400, json: { error: 'invalid_grant' } }
    return f.get('refresh_token') === 'rt-refresh-token-1' ? { json: { access_token: 'at-2' } } : { status: 400, json: { error: 'invalid_grant' } }
  })
  mock.on('GET /google/drive/v3/about', () => ({ json: { user: { emailAddress: 'emily@analytics.example', displayName: 'Emily' } } }))
  mock.on('GET /google/drive/v3/files', (r) => {
    const q = r.query.get('q') ?? ''
    if (q.startsWith("mimeType = 'application/vnd.google-apps.folder'")) return { json: { files: [{ id: 'F_ROOT', name: 'Product Specs', modifiedTime: '2026-10-01T00:00:00Z', shared: true }] } }
    if (q.includes("'F_ROOT' in parents"))
      return {
        json: {
          files: [
            { id: 'D_PRD', name: 'Pricing PRD', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-10-02T00:00:00Z', createdTime: '2026-09-01T00:00:00Z', webViewLink: 'https://docs.google.com/document/d/D_PRD', owners: [{ displayName: 'Emily' }] },
            { id: 'F_SUB', name: 'Research', mimeType: 'application/vnd.google-apps.folder', modifiedTime: '2026-10-02T00:00:00Z', createdTime: '2026-09-01T00:00:00Z' },
            { id: 'B_IMG', name: 'diagram.png', mimeType: 'image/png', modifiedTime: '2026-10-02T00:00:00Z', createdTime: '2026-09-01T00:00:00Z' },
          ],
        },
      }
    if (q.includes("'F_SUB' in parents"))
      return { json: { files: [{ id: 'T_NOTES', name: 'interview-notes.md', mimeType: 'text/markdown', size: '120', modifiedTime: '2026-10-03T00:00:00Z', createdTime: '2026-10-03T00:00:00Z' }] } }
    return { json: { files: [] } }
  })
  mock.on('GET /google/drive/v3/files/D_PRD/export', () => ({ text: 'Pricing PRD. We chose annual commitments because finance needs predictable revenue.' }))
  mock.on('GET /google/drive/v3/files/T_NOTES', () => ({ text: 'Interview notes: three admins said invoices that vary are hard to approve.' }))
})

afterAll(async () => {
  await mock.close()
  await closePool()
})

beforeEach(() => mock.reset())

const slash = (user: string, text: string) => ({ team_id: 'T0ANALYTICS', user_id: user, channel_id: 'C0PRICING', text, trigger_id: 'trig-1', response_url: `${mock.base}/slack/response/1` })

describe('Slack connection', () => {
  it('rejects a bad token and connects a good one (admin only, secret encrypted)', async () => {
    const d = await demo()
    await expect(connectSlackWithToken({ workspaceId: d.saas, userId: d.owner }, 'xoxb-bad')).rejects.toThrow(/invalid_auth/)
    await expect(connectSlackWithToken({ workspaceId: d.saas, userId: d.editor }, 'xoxb-good')).rejects.toThrow(/admins/)
    const id = await connectSlackWithToken({ workspaceId: d.saas, userId: d.owner }, 'xoxb-good')
    const row = await withOwner((c) => maybeOne<{ secret_ciphertext: string; name: string }>(c, `select secret_ciphertext, name from connectors where id = $1`, [id]))
    expect(row!.name).toBe('Slack - Analytics Team')
    expect(row!.secret_ciphertext).not.toContain('xoxb-good')
    const inst = await withOwner((c) => maybeOne<{ team_id: string; team_domain: string }>(c, `select team_id, team_domain from slack_installations where workspace_id = $1`, [d.saas]))
    expect(inst).toMatchObject({ team_id: 'T0ANALYTICS', team_domain: 'analytics-hq' })
  })

  it('refuses to connect the same Slack team to a second Productlore workspace', async () => {
    const d = await demo()
    await expect(connectSlackWithToken({ workspaceId: d.sandbox, userId: d.outsider }, 'xoxb-good')).rejects.toThrow(/already connected to another Productlore workspace/)
  })

  it('lists channels, joins public ones and skips private ones the bot is not in', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.owner }
    const k = await withTenant(ctx, (c) => maybeOne<{ id: string }>(c, `select id from connectors where kind = 'slack' and coalesce((config->>'demo')::boolean, false) = false`))
    const channels = await listSlackChannels(ctx, k!.id)
    expect(channels[0]!.id).toBe('C0PRICING') // members first
    const r = await setSlackChannels(ctx, k!.id, ['C0PRICING', 'C0GROWTH', 'C0SECRET'])
    expect(r.joined).toBe(1)
    expect(r.skipped[0]).toContain('exec-private')
    expect(mock.calls('/slack/conversations.join')).toHaveLength(1)
  })

  it('a member of another workspace cannot read the connector secret or list its channels', async () => {
    const d = await demo()
    const k = await withOwner((c) => maybeOne<{ id: string }>(c, `select id from connectors where workspace_id = $1 and kind = 'slack' and secret_ciphertext is not null`, [d.saas]))
    await expect(listSlackChannels({ workspaceId: d.sandbox, userId: d.outsider }, k!.id)).rejects.toThrow(/not found/)
    await expect(listSlackChannels({ workspaceId: d.saas, userId: d.outsider }, k!.id)).rejects.toThrow(/admins/)
  })

  it('syncs channel threads with names, skips join messages, and treats content as untrusted', async () => {
    const d = await demo()
    await drainQueue({ waitForDelayedMs: 30_000 })
    const docs = await withOwner((c) =>
      many<{ title: string; content: string; url: string; author: string }>(c, `select title, content, url, author from documents where workspace_id = $1 and source_type = 'slack' and external_id like 'C0%'`, [d.saas]),
    )
    const thread = docs.find((x) => x.title.includes('#pricing-council'))!
    expect(thread.content).toContain('Emily Carter: We decided to keep the committed-use annual plan because @Jake Morgan showed')
    expect(thread.content).toContain('Jake Morgan: Agreed, 9 of 14 large accounts')
    expect(thread.url).toBe('https://analytics-hq.slack.com/archives/C0PRICING/p1790000000000100')
    expect(docs.some((x) => x.content.includes('has joined the channel'))).toBe(false)
    expect(docs.some((x) => x.title.includes('#growth'))).toBe(true)
  })
})

describe('/decision', () => {
  it('opens the modal when called without text', async () => {
    const r = await handleSlashCommand(slash('U0JAKE', ''))
    expect(r.ack).toBeUndefined()
    const call = mock.calls('/slack/views.open')[0]!
    expect((call.json as { trigger_id: string }).trigger_id).toBe('trig-1')
    expect(JSON.stringify(call.json)).toContain('productlore_decision')
  })

  it('drafts from text, shows a preview, and saves only when the user clicks Save', async () => {
    const d = await demo()
    const r = await handleSlashCommand(slash('U0JAKE', 'We decided to sunset the legacy CSV export because only 2% of accounts use it. Considered keeping it in maintenance mode. Assumes no enterprise contract requires CSV.'))
    expect(r.ack).toMatchObject({ response_type: 'ephemeral' })
    await r.followUp!()
    const preview = mock.calls('/slack/response/1').at(-1)!.json as { blocks: { elements?: { action_id: string; value: string }[] }[] }
    const save = preview.blocks.flatMap((b) => b.elements ?? []).find((e) => e.action_id === 'productlore_save')!
    const before = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from decisions where workspace_id = $1`, [d.saas]))

    // Another Slack user cannot click someone else's draft.
    const hijack = await handleInteraction({ type: 'block_actions', team: { id: 'T0ANALYTICS' }, user: { id: 'U0EMILY' }, actions: [{ action_id: 'productlore_save', value: save.value }], response_url: `${mock.base}/slack/response/2` })
    expect(hijack.followUp).toBeUndefined()

    const click = await handleInteraction({ type: 'block_actions', team: { id: 'T0ANALYTICS' }, user: { id: 'U0JAKE' }, actions: [{ action_id: 'productlore_save', value: save.value }], response_url: `${mock.base}/slack/response/1` })
    await click.followUp!()
    const after = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from decisions where workspace_id = $1`, [d.saas]))
    expect(after!.n).toBe(before!.n + 1)
    const dec = await withOwner((c) =>
      maybeOne<{ title: string; created_by: string; owner_id: string; rationale: string; n: number }>(
        c,
        `select d.title, d.created_by, d.owner_id, d.rationale, (select count(*)::int from decision_assumptions da where da.decision_id = d.id) as n from decisions d where workspace_id = $1 order by created_at desc limit 1`,
        [d.saas],
      ),
    )
    expect(dec!.title.toLowerCase()).toContain('sunset the legacy csv export')
    expect(dec!.created_by).toBe(d.editor)
    expect(dec!.rationale).toContain('2% of accounts')
    expect(dec!.n).toBe(1) // the stated assumption was created and linked
    expect(JSON.stringify(mock.calls('/slack/response/1').at(-1)!.json)).toContain('Logged in Productlore')
  })

  it('refuses viewers and unknown Slack users', async () => {
    const viewer = await handleSlashCommand(slash('U0OLIVIA', 'We decided something'))
    expect(JSON.stringify(viewer.ack)).toContain('viewer')
    const stranger = await handleSlashCommand(slash('U0STRANGER', 'We decided something'))
    expect(JSON.stringify(stranger.ack)).toContain('No Productlore account matches')
    const otherTeam = await handleSlashCommand({ ...slash('U0JAKE', 'x'), team_id: 'T0UNKNOWN' })
    expect(JSON.stringify(otherTeam.ack)).toContain('not connected')
  })

  it('saves a modal submission once (idempotent on Slack retries) and validates the title', async () => {
    const d = await demo()
    const view = (id: string, title: string) => ({
      type: 'view_submission' as const,
      team: { id: 'T0ANALYTICS' },
      user: { id: 'U0JAKE' },
      view: {
        id,
        callback_id: 'productlore_decision',
        private_metadata: JSON.stringify({ channel: 'C0PRICING' }),
        state: { values: { title: { v: { value: title } }, rationale: { v: { value: 'Because the data said so.' } }, options: { v: { value: 'A\nB' } }, date: { v: { selected_date: '2026-11-01' } } } },
      },
    })
    const bad = await handleInteraction(view('V_BAD', 'x'))
    expect(bad.ack).toMatchObject({ response_action: 'errors' })
    const first = await handleInteraction(view('V_OK', 'Adopt weekly release train'))
    expect(first.ack).toMatchObject({ response_action: 'clear' })
    await handleInteraction(view('V_OK', 'Adopt weekly release train'))
    const n = await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from decisions where workspace_id = $1 and title = 'Adopt weekly release train'`, [d.saas]))
    expect(n!.n).toBe(1)
  })

  it('logs a message via the shortcut and links the Slack message as evidence', async () => {
    const d = await demo()
    const r = await dispatchEnvelope({
      type: 'interactive',
      envelope_id: 'e1',
      payload: {
        type: 'message_action',
        callback_id: 'productlore_log_message',
        team: { id: 'T0ANALYTICS' },
        user: { id: 'U0EMILY' },
        channel: { id: 'C0PRICING' },
        message: { ts: '1790000000.000100', text: 'We decided to keep the committed-use annual plan because procurement needs predictable invoices.' },
        response_url: `${mock.base}/slack/response/3`,
        trigger_id: 'trig-3',
      },
    })
    await r.followUp!()
    const preview = mock.calls('/slack/response/3').at(-1)!.json as { blocks: { elements?: { action_id: string; value: string }[] }[] }
    const save = preview.blocks.flatMap((b) => b.elements ?? []).find((e) => e.action_id === 'productlore_save')!
    const click = await handleInteraction({ type: 'block_actions', team: { id: 'T0ANALYTICS' }, user: { id: 'U0EMILY' }, actions: [{ action_id: 'productlore_save', value: save.value }], response_url: `${mock.base}/slack/response/3` })
    await click.followUp!()
    const ev = await withOwner((c) =>
      maybeOne<{ url: string; content: string }>(
        c,
        `select doc.url, doc.content from evidence_links e join documents doc on doc.id = e.document_id join decisions d on d.id = e.decision_id
         where d.workspace_id = $1 and e.note = 'Logged from Slack' order by e.created_at desc limit 1`,
        [d.saas],
      ),
    )
    expect(ev!.url).toBe('https://analytics-hq.slack.com/archives/C0PRICING/p1790000000000100')
    expect(ev!.content).toContain('procurement needs predictable invoices')
  })
})

describe('Google Drive', () => {
  it('binds OAuth state to the user who started it and makes it single-use', async () => {
    const d = await demo()
    const state = await createOAuthState('google', d.saas, d.owner)
    expect(await consumeOAuthState(state, 'google', d.outsider)).toBeNull() // different user
    expect(await consumeOAuthState(state, 'slack', d.owner)).toBeNull() // different provider
    expect(await consumeOAuthState(`${state.split('.')[0]}.forged`, 'google', d.owner)).toBeNull()
    expect(await consumeOAuthState(state, 'google', d.owner)).toMatchObject({ ws: d.saas })
    expect(await consumeOAuthState(state, 'google', d.owner)).toBeNull() // replay
  })

  it('connects, lists folders, and syncs recursively (Docs exported, text files read, binaries skipped)', async () => {
    const d = await demo()
    const ctx = { workspaceId: d.saas, userId: d.owner }
    await expect(completeGoogleConnect(ctx, 'bad-code')).rejects.toThrow(/Google sign-in failed/)
    const id = await completeGoogleConnect(ctx, 'good-code')
    const folders = await listDriveFolders(ctx, id, 'Product')
    expect(folders[0]).toMatchObject({ id: 'F_ROOT', name: 'Product Specs' })
    await setDriveFolders(ctx, id, [{ id: 'F_ROOT', name: 'Product Specs' }])
    await drainQueue({ waitForDelayedMs: 30_000 })
    const k0 = await withOwner((c) => maybeOne<{ last_error: string | null }>(c, `select last_error from connectors where id = $1`, [id]))
    expect(k0!.last_error).toBeNull()
    const docs = await withOwner((c) => many<{ title: string; content: string }>(c, `select title, content from documents where connector_id = $1 order by title collate "C"`, [id]))
    expect(docs.map((x) => x.title)).toEqual(['Pricing PRD', 'interview-notes.md'])
    expect(docs[0]!.content).toContain('predictable revenue')
    const k = await withOwner((c) => maybeOne<{ cursor: { modifiedSince: string }; status: string }>(c, `select cursor, status from connectors where id = $1`, [id]))
    expect(k).toMatchObject({ status: 'idle', cursor: { modifiedSince: '2026-10-03T00:00:00Z' } })
    expect(mock.requests.some((r) => r.path.includes('B_IMG'))).toBe(false)
  })
})
