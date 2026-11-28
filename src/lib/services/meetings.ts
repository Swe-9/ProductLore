/**
 * Live meeting capture.
 *
 * A meeting is captured live (browser speech-to-text or typed notes, appended
 * in chunks) or pasted / uploaded afterwards. When it ends, the transcript is:
 *  1. ingested as a "meeting" source (searchable, citable in Ask why, screened
 *     for prompt injection like everything else), and
 *  2. analysed into *proposed* decisions, assumptions and action items. Each
 *     proposal must quote the transcript verbatim or it is dropped; nothing is
 *     saved as a real record until a human accepts it.
 */
import { llmFor } from '@/lib/ai/policy'
import { providerLabel } from '@/lib/ai/llm'
import { meetingExtractPrompt } from '@/lib/ai/prompts'
import { type MeetingExtract, meetingExtractSchema } from '@/lib/ai/schemas'
import type { GenerateMeta } from '@/lib/ai/types'
import { quoteAppearsIn } from '@/lib/citations/validate'
import { type Queryable, maybeOne, one } from '@/lib/db'
import { sanitizeUntrusted } from '@/lib/security/injection'
import { audit } from './audit'
import { ingestDocument } from './indexing'
import type { Actor } from './records'

export interface MeetingRow {
  id: string
  title: string
  status: 'live' | 'ended'
  transcript: string
  attendees: string[]
  area_id: string | null
  extracted: (MeetingExtract & { provider?: string; accepted?: Record<string, string> }) | Record<string, never>
  document_id: string | null
  started_at: string
  ended_at: string | null
  created_by_name: string | null
}

export const MAX_TRANSCRIPT = 200_000

export async function startMeeting(c: Queryable, actor: Actor, input: { title: string; attendees: string[]; areaId: string | null; transcript?: string }) {
  const r = await one<{ id: string }>(
    c,
    `insert into meetings (workspace_id, title, attendees, area_id, transcript, created_by) values ($1, $2, $3, $4, $5, $6) returning id`,
    [actor.workspaceId, input.title.slice(0, 200), input.attendees.slice(0, 30).map((a) => a.slice(0, 80)), input.areaId, (input.transcript ?? '').slice(0, MAX_TRANSCRIPT), actor.userId],
  )
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'meeting.started', entity: 'meeting', entityId: r.id, data: { title: input.title.slice(0, 200) } })
  return r.id
}

/** Appends a chunk from live capture. Only while the meeting is live. */
export async function appendTranscript(c: Queryable, id: string, chunk: string) {
  const text = sanitizeUntrusted(chunk).slice(0, 5000).trim()
  if (!text) return
  await c.query(
    `update meetings set transcript = left(transcript || case when transcript = '' then '' else E'\\n' end || $2, ${MAX_TRANSCRIPT}) where id = $1 and status = 'live'`,
    [id, text],
  )
}

export async function saveTranscript(c: Queryable, id: string, transcript: string) {
  await c.query(`update meetings set transcript = $2 where id = $1 and status = 'live'`, [id, sanitizeUntrusted(transcript).slice(0, MAX_TRANSCRIPT)])
}

/** Ends the meeting, indexes it as a source and extracts proposals. */
export async function endMeeting(c: Queryable, actor: Actor, id: string): Promise<MeetingExtract & { provider: string }> {
  const m = await maybeOne<{ title: string; transcript: string; attendees: string[]; area_id: string | null; started_at: string }>(c, `select title, transcript, attendees, area_id, started_at::text from meetings where id = $1`, [id])
  if (!m) throw new Error('Meeting not found')
  if (m.transcript.trim().length < 20) throw new Error('The transcript is too short to analyse. Capture or paste a bit more first.')
  const doc = await ingestDocument(c, actor.workspaceId, {
    sourceType: 'meeting',
    externalId: `meeting:${id}`,
    title: `Meeting: ${m.title}`,
    content: [`Meeting: ${m.title}`, m.attendees.length ? `Attendees: ${m.attendees.join(', ')}` : '', m.transcript].filter(Boolean).join('\n'),
    author: null,
    sourceCreatedAt: m.started_at,
    areaId: m.area_id,
    metadata: { meetingId: id },
  })
  const llm = await llmFor(c, actor.workspaceId, actor.userId)
  const meta: GenerateMeta = {}
  const { system, prompt } = meetingExtractPrompt({ title: m.title, attendees: m.attendees }, m.transcript)
  const raw = await llm.generate({ task: 'meeting_extract', system, prompt, schema: meetingExtractSchema, input: { transcript: m.transcript }, meta, temperature: 0.1, maxTokens: 3000 })
  // Keep only proposals whose quote really appears in the transcript.
  const grounded = <T extends { quote: string }>(xs: T[]) => xs.filter((x) => x.quote.trim().length >= 8 && quoteAppearsIn(x.quote, m.transcript))
  const out = {
    summary: raw.summary.slice(0, 800),
    decisions: grounded(raw.decisions),
    assumptions: grounded(raw.assumptions),
    actionItems: grounded(raw.actionItems),
    openQuestions: raw.openQuestions.slice(0, 8),
    provider: meta.provider ?? providerLabel(llm),
    accepted: {},
  }
  await c.query(`update meetings set status = 'ended', ended_at = now(), extracted = $2, document_id = $3 where id = $1`, [id, JSON.stringify(out), doc.id])
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'meeting.ended', entity: 'meeting', entityId: id, data: { title: m.title, decisions: out.decisions.length, actionItems: out.actionItems.length } })
  return out
}

export function getMeeting(c: Queryable, id: string) {
  return maybeOne<MeetingRow>(
    c,
    `select m.id, m.title, m.status, m.transcript, m.attendees, m.area_id, m.extracted, m.document_id, m.started_at::text, m.ended_at::text, u.name as created_by_name
     from meetings m left join users u on u.id = m.created_by where m.id = $1`,
    [id],
  )
}

/** Marks a proposal as accepted (so the UI shows it as done), storing the created record's id. */
export async function markAccepted(c: Queryable, meetingId: string, key: string, recordId: string) {
  await c.query(`update meetings set extracted = jsonb_set(extracted, array['accepted', $2], to_jsonb($3::text), true) where id = $1`, [meetingId, key, recordId])
}
