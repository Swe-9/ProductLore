import 'server-only'
import { cookies, headers } from 'next/headers'
import { forbidden, redirect } from 'next/navigation'
import { cache } from 'react'
import { avatarUrl } from '@/lib/avatars'
import { type TenantContext, maybeOne, withOwner, withTenant } from '@/lib/db'
import { env } from '@/lib/env'
import { hashToken, randomToken } from '@/lib/security/crypto'
import type pg from 'pg'

export const SESSION_COOKIE = 'productlore_session'
export const WORKSPACE_COOKIE = 'productlore_ws'

export type Role = 'owner' | 'admin' | 'editor' | 'viewer'
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 }
export const hasRole = (role: Role, min: Role) => RANK[role] >= RANK[min]

export interface SessionUser {
  id: string
  email: string
  name: string
  /** Profile picture URL (null = initials). */
  avatarUrl: string | null
}

export interface WorkspaceContext {
  user: SessionUser
  workspace: { id: string; name: string; slug: string }
  role: Role
  memberships: { id: string; name: string; slug: string; role: Role }[]
}

function cookieOptions(maxAgeSec: number) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: env().NODE_ENV === 'production', path: '/', maxAge: maxAgeSec }
}

export async function createSession(userId: string) {
  const token = randomToken(32)
  const ttlDays = env().SESSION_TTL_DAYS
  const ua = (await headers()).get('user-agent')?.slice(0, 300) ?? null
  await withOwner((c) =>
    c.query(`insert into sessions (token_hash, user_id, expires_at, user_agent) values ($1, $2, now() + make_interval(days => $3), $4)`, [hashToken(token), userId, ttlDays, ua]),
  )
  ;(await cookies()).set(SESSION_COOKIE, token, cookieOptions(ttlDays * 86_400))
}

export async function destroySession() {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (token) await withOwner((c) => c.query(`delete from sessions where token_hash = $1`, [hashToken(token)]))
  jar.delete(SESSION_COOKIE)
  jar.delete(WORKSPACE_COOKIE)
}

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  if (!token || token.length > 100) return null
  return withOwner(async (c) => {
    const row = await maybeOne<{ id: string; email: string; name: string; avatar_updated_at: string | null; has_avatar: boolean; last_seen_at: Date }>(
      c,
      `select u.id, u.email, u.name, u.avatar is not null as has_avatar, u.avatar_updated_at::text, s.last_seen_at from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now()`,
      [hashToken(token)],
    )
    if (row && Date.now() - row.last_seen_at.getTime() > 3_600_000) {
      await c.query(`update sessions set last_seen_at = now() where token_hash = $1`, [hashToken(token)])
    }
    return row ? { id: row.id, email: row.email, name: row.name, avatarUrl: row.has_avatar ? avatarUrl(row.id, row.avatar_updated_at) : null } : null
  })
})

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  return user
}

/** Resolves the active workspace from the cookie (falling back to the first membership) and verifies membership. */
export const getWorkspaceContext = cache(async (): Promise<WorkspaceContext | null> => {
  const user = await getSessionUser()
  if (!user) return null
  const memberships = await withOwner((c) =>
    c
      .query<{ id: string; name: string; slug: string; role: Role }>(
        `select w.id, w.name, w.slug, m.role from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = $1 order by w.created_at`,
        [user.id],
      )
      .then((r) => r.rows),
  )
  if (memberships.length === 0) return null
  const wanted = (await cookies()).get(WORKSPACE_COOKIE)?.value
  const active = memberships.find((m) => m.slug === wanted) ?? memberships[0]!
  return { user, workspace: { id: active.id, name: active.name, slug: active.slug }, role: active.role, memberships }
})

export async function requireWorkspace(min: Role = 'viewer'): Promise<WorkspaceContext> {
  const user = await requireUser()
  const ctx = await getWorkspaceContext()
  if (!ctx) redirect('/onboarding')
  if (!hasRole(ctx.role, min)) throw new AuthorizationError(`This action requires the ${min} role (you are ${ctx.role}).`)
  void user
  return ctx
}

export class AuthorizationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthorizationError'
  }
}

export function tenantOf(ctx: WorkspaceContext): TenantContext {
  return { workspaceId: ctx.workspace.id, userId: ctx.user.id }
}

/** Run `fn` in an RLS-scoped transaction for the current user + workspace. */
export async function tenantTx<T>(min: Role, fn: (c: pg.PoolClient, ctx: WorkspaceContext) => Promise<T>): Promise<T> {
  const ctx = await requireWorkspace(min)
  return withTenant(tenantOf(ctx), (c) => fn(c, ctx))
}

export async function setActiveWorkspace(slug: string) {
  ;(await cookies()).set(WORKSPACE_COOKIE, slug, cookieOptions(365 * 86_400))
}

/**
 * Page-level variant of tenantTx: users below `min` get the 403 page
 * (app/forbidden.tsx) instead of an error boundary.
 */
export async function pageTx<T>(min: Role, fn: (c: pg.PoolClient, ctx: WorkspaceContext) => Promise<T>): Promise<T> {
  const ctx = await requireWorkspace('viewer')
  if (!hasRole(ctx.role, min)) forbidden()
  return withTenant(tenantOf(ctx), (c) => fn(c, ctx))
}
