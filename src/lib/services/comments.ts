/**
 * Comments with @mentions on tasks, decisions and assumptions.
 *
 * Mentions are written as @[Name](user-uuid) by the composer and stored as
 * plain text plus the list of mentioned member ids. Only current members of
 * the workspace can be mentioned; each gets a notification (not the author).
 * Participants (earlier commenters and the record's owner/assignee) are
 * notified of replies too, like GitHub / Linear threads.
 */
import { type Queryable, many, maybeOne, one } from '@/lib/db'
import { audit } from './audit'
import type { Actor } from './records'

export type CommentTarget = 'task' | 'decision' | 'assumption'

export interface CommentRow {
  id: string
  author_id: string | null
  author_name: string | null
  body: string
  mentions: string[]
  created_at: string
  edited_at: string | null
}

const MENTION = /@\[([^\]]{1,120})\]\(([0-9a-f-]{36})\)/g

export function parseMentions(body: string): string[] {
  return [...new Set([...body.matchAll(MENTION)].map((m) => m[2]!))]
}

/** "@[Emily Carter](uuid) can you check?" -> "@Emily Carter can you check?" */
export function plainText(body: string): string {
  return body.replace(MENTION, '@$1')
}

const TARGET: Record<CommentTarget, { table: string; title: string; owner: string; href: (id: string) => string }> = {
  task: { table: 'tasks', title: 'title', owner: 'assignee_id', href: (id) => `/tasks?open=${id}` },
  decision: { table: 'decisions', title: 'title', owner: 'owner_id', href: (id) => `/decisions/${id}` },
  assumption: { table: 'assumptions', title: 'statement', owner: 'owner_id', href: (id) => `/assumptions/${id}` },
}

export const listComments = (c: Queryable, target: CommentTarget, id: string) =>
  many<CommentRow>(
    c,
    `select m.id, m.author_id, u.name as author_name, m.body, m.mentions, m.created_at::text, m.edited_at::text
     from comments m left join users u on u.id = m.author_id where m.target = $1 and m.target_id = $2 order by m.created_at`,
    [target, id],
  )

export async function addComment(c: Queryable, actor: Actor, target: CommentTarget, targetId: string, rawBody: string): Promise<string> {
  const body = rawBody.trim().slice(0, 5000)
  if (!body) throw new Error('Write something first')
  const t = TARGET[target]
  const rec = await maybeOne<{ title: string; owner: string | null }>(c, `select ${t.title} as title, ${t.owner} as owner from ${t.table} where id = $1`, [targetId])
  if (!rec) throw new Error('Record not found')
  // Only real members of this workspace can be mentioned.
  const members = new Set((await many<{ user_id: string }>(c, `select user_id from memberships`)).map((m) => m.user_id))
  const mentions = parseMentions(body).filter((id) => members.has(id))
  const r = await one<{ id: string }>(
    c,
    `insert into comments (workspace_id, target, target_id, author_id, body, mentions) values ($1, $2, $3, $4, $5, $6) returning id`,
    [actor.workspaceId, target, targetId, actor.userId, body, mentions],
  )
  const author = (await maybeOne<{ name: string }>(c, `select name from users where id = $1`, [actor.userId]))?.name ?? 'Someone'
  const preview = plainText(body).slice(0, 180)
  const title = rec.title.slice(0, 80)
  const notify = async (userId: string, kind: string, heading: string) => {
    if (userId === actor.userId) return
    await c.query(`insert into notifications (workspace_id, user_id, kind, title, body, link) values ($1, $2, $3, $4, $5, $6)`, [actor.workspaceId, userId, kind, heading, preview, t.href(targetId)])
  }
  for (const u of mentions) await notify(u, 'comment.mention', `${author} mentioned you on “${title}”`)
  // Thread participants and the owner hear about replies (once, and not if already mentioned).
  const earlier = (await many<{ author_id: string }>(c, `select distinct author_id from comments where target = $1 and target_id = $2 and author_id is not null and id <> $3`, [target, targetId, r.id])).map((x) => x.author_id)
  for (const u of new Set([...earlier, ...(rec.owner ? [rec.owner] : [])])) {
    if (!mentions.includes(u) && members.has(u)) await notify(u, 'comment.reply', `${author} commented on “${title}”`)
  }
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'comment.added', entity: target, entityId: targetId, data: { title, mentions: mentions.length } })
  return r.id
}

export async function editComment(c: Queryable, id: string, rawBody: string) {
  const body = rawBody.trim().slice(0, 5000)
  if (!body) throw new Error('Comment cannot be empty')
  const r = await c.query(`update comments set body = $2, mentions = $3, edited_at = now() where id = $1`, [id, body, parseMentions(body)])
  if (!r.rowCount) throw new Error('You can only edit your own comments')
}

export async function deleteComment(c: Queryable, id: string) {
  const r = await c.query(`delete from comments where id = $1`, [id])
  if (!r.rowCount) throw new Error('You can only delete your own comments')
}
