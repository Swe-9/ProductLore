/** Account + workspace lifecycle. Runs as schema owner: these operations precede any tenant context. */
import { z } from 'zod'
import { type Queryable, maybeOne, withOwner } from '@/lib/db'
import { hashPassword, hashToken, verifyPassword } from '@/lib/security/crypto'

export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(200)
  .refine((p) => /[a-zA-Z]/.test(p) && /[0-9\W]/.test(p), 'Use letters and at least one number or symbol')

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  password: passwordSchema,
  workspaceName: z.string().trim().min(2).max(120),
})

export function slugify(s: string): string {
  const base = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return base.length >= 3 ? base : `${base || 'ws'}-${Math.random().toString(36).slice(2, 6)}`
}

export async function uniqueWorkspaceSlug(c: Queryable, name: string): Promise<string> {
  const base = slugify(name)
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`
    if (!(await maybeOne(c, `select 1 from workspaces where slug = $1`, [slug]))) return slug
  }
  throw new Error('Could not allocate workspace slug')
}

export async function createUser(c: Queryable, input: { name: string; email: string; password: string }): Promise<string> {
  const exists = await maybeOne(c, `select 1 from users where email = $1`, [input.email.toLowerCase()])
  if (exists) throw new AccountError('An account with this email already exists.')
  const r = await c.query<{ id: string }>(`insert into users (email, name, password_hash) values ($1, $2, $3) returning id`, [input.email.toLowerCase(), input.name, await hashPassword(input.password)])
  return r.rows[0]!.id
}

export async function createWorkspace(c: Queryable, ownerId: string, name: string): Promise<{ id: string; slug: string }> {
  const slug = await uniqueWorkspaceSlug(c, name)
  const ws = await c.query<{ id: string }>(`insert into workspaces (name, slug) values ($1, $2) returning id`, [name, slug])
  const id = ws.rows[0]!.id
  await c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')`, [id, ownerId])
  await c.query(`insert into product_areas (workspace_id, name, slug, description) values ($1, 'General', 'general', 'Default product area')`, [id])
  await c.query(`insert into audit_events (workspace_id, actor_id, action, entity, entity_id) values ($1, $2, 'workspace.created', 'workspace', $1)`, [id, ownerId])
  return { id, slug }
}

export class AccountError extends Error {}

const MAX_FAILURES = 8
const WINDOW_MIN = 15

/**
 * Credential check with per-email + per-IP throttling (constant-ish time on
 * unknown users). Opens its own transaction so failed-attempt counters are
 * committed even though the login is rejected.
 */
export async function authenticate(email: string, password: string, ip: string): Promise<string> {
  const result = await withOwner((c) => checkCredentials(c, email, password, ip))
  if (!result.ok) throw new AccountError(result.error)
  return result.userId
}

async function checkCredentials(c: Queryable, email: string, password: string, ip: string): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const keys = [`email:${email.toLowerCase()}`, `ip:${ip}`]
  for (const key of keys) {
    const t = await maybeOne<{ locked_until: Date | null }>(c, `select locked_until from auth_throttle where key = $1`, [key])
    if (t?.locked_until && t.locked_until > new Date()) return { ok: false, error: 'Too many failed attempts. Try again in a few minutes.' }
  }
  const user = await maybeOne<{ id: string; password_hash: string }>(c, `select id, password_hash from users where email = $1`, [email.toLowerCase()])
  const ok = user
    ? await verifyPassword(password, user.password_hash)
    : (await verifyPassword(password, 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), false)
  if (!ok || !user) {
    for (const key of keys) {
      await c.query(
        `insert into auth_throttle (key, failures, window_start) values ($1, 1, now())
         on conflict (key) do update set
           failures = case when auth_throttle.window_start < now() - make_interval(mins => $2) then 1 else auth_throttle.failures + 1 end,
           window_start = case when auth_throttle.window_start < now() - make_interval(mins => $2) then now() else auth_throttle.window_start end,
           locked_until = case when (case when auth_throttle.window_start < now() - make_interval(mins => $2) then 1 else auth_throttle.failures + 1 end) >= $3
                               then now() + make_interval(mins => $2) else null end`,
        [key, WINDOW_MIN, MAX_FAILURES],
      )
    }
    return { ok: false, error: 'Invalid email or password.' }
  }
  await c.query(`delete from auth_throttle where key = any($1)`, [keys])
  return { ok: true, userId: user.id }
}

export async function acceptInvitation(c: Queryable, token: string, userId: string, email: string): Promise<{ workspaceId: string; slug: string }> {
  const inv = await maybeOne<{ id: string; workspace_id: string; email: string; role: string; slug: string }>(
    c,
    `select i.id, i.workspace_id, i.email, i.role, w.slug from invitations i join workspaces w on w.id = i.workspace_id
     where i.token_hash = $1 and i.accepted_at is null and i.expires_at > now()`,
    [hashToken(token)],
  )
  if (!inv) throw new AccountError('This invitation is invalid or has expired.')
  if (inv.email !== email.toLowerCase()) throw new AccountError(`This invitation was sent to ${inv.email}. Sign in with that email to accept it.`)
  await c.query(`insert into memberships (workspace_id, user_id, role) values ($1, $2, $3) on conflict (workspace_id, user_id) do nothing`, [inv.workspace_id, userId, inv.role])
  await c.query(`update invitations set accepted_at = now() where id = $1`, [inv.id])
  await c.query(`insert into audit_events (workspace_id, actor_id, action, entity, entity_id, data) values ($1, $2, 'member.joined', 'membership', $2, $3)`, [inv.workspace_id, userId, { role: inv.role }])
  return { workspaceId: inv.workspace_id, slug: inv.slug }
}
