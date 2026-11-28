/**
 * Shareable read-only links.
 *
 * A link shows exactly one record (a decision, assumption, brief, learning or
 * the workspace timeline) to anyone who has the URL, without an account.
 *  - 32-byte random token; only its hash is stored (like sessions)
 *  - optional expiry; revocable at any time; view count recorded
 *  - the public page renders a fixed, minimal projection of the record: no
 *    source documents, no other records, no member emails
 */
import { hashToken, randomToken } from '@/lib/security/crypto'
import { type Queryable, many, maybeOne, withOwner } from '@/lib/db'
import { audit } from './audit'
import type { Actor } from './records'

export type ShareTarget = 'decision' | 'assumption' | 'brief' | 'learning' | 'timeline'

export async function createShareLink(c: Queryable, actor: Actor, target: ShareTarget, targetId: string | null, expiresInDays: number | null): Promise<string> {
  const table = { decision: 'decisions', assumption: 'assumptions', brief: 'briefs', learning: 'learnings', timeline: null }[target]
  let title = 'Timeline'
  if (table) {
    const r = await maybeOne<{ t: string; status?: string }>(c, `select ${target === 'assumption' ? 'statement' : 'title'} as t${target === 'brief' || target === 'learning' ? ', status::text as status' : ''} from ${table} where id = $1`, [targetId])
    if (!r) throw new Error('Record not found')
    if ((target === 'brief' || target === 'learning') && r.status !== 'published') throw new Error('Only published (human-approved) briefs and learnings can be shared.')
    title = r.t
  }
  const token = randomToken(32)
  await c.query(
    `insert into share_links (workspace_id, token_hash, target, target_id, title, created_by, expires_at) values ($1, $2, $3, $4, $5, $6, case when $7::int is null then null else now() + make_interval(days => $7::int) end)`,
    [actor.workspaceId, hashToken(token), target, table ? targetId : null, title.slice(0, 200), actor.userId, expiresInDays],
  )
  await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'share.created', entity: target, entityId: table ? targetId : null, data: { title: title.slice(0, 200), expiresInDays } })
  return token
}

export function listShareLinks(c: Queryable) {
  return many<{ id: string; target: ShareTarget; target_id: string | null; title: string; expires_at: string | null; revoked_at: string | null; views: number; last_viewed_at: string | null; created_at: string; created_by_name: string | null }>(
    c,
    `select s.id, s.target, s.target_id, s.title, s.expires_at::text, s.revoked_at::text, s.views, s.last_viewed_at::text, s.created_at::text, u.name as created_by_name
     from share_links s left join users u on u.id = s.created_by order by s.created_at desc limit 50`,
  )
}

export async function revokeShareLink(c: Queryable, actor: Actor, id: string) {
  const r = await c.query<{ title: string }>(`update share_links set revoked_at = now() where id = $1 and revoked_at is null returning title`, [id])
  if (r.rowCount) await audit(c, { workspaceId: actor.workspaceId, actorId: actor.userId, action: 'share.revoked', entity: 'share_link', entityId: id, data: { title: r.rows[0]!.title } })
}

/** Public lookup by raw token (owner connection, no tenant context). */
export async function resolveShare(token: string) {
  if (!/^[\w-]{20,100}$/.test(token)) return null
  return withOwner(async (c) => {
    const s = await maybeOne<{ id: string; workspace_id: string; target: ShareTarget; target_id: string | null; workspace: string }>(
      c,
      `select s.id, s.workspace_id, s.target, s.target_id, w.name as workspace from share_links s join workspaces w on w.id = s.workspace_id
       where s.token_hash = $1 and s.revoked_at is null and (s.expires_at is null or s.expires_at > now())`,
      [hashToken(token)],
    )
    if (!s) return null
    await c.query(`update share_links set views = views + 1, last_viewed_at = now() where id = $1`, [s.id])
    return s
  })
}
