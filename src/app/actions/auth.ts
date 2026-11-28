'use server'

import { assertNotDemo, demoLoginsEnabled } from '@/lib/auth/demo'
import { demoExplorer } from '@/lib/seed/demo-data'
import { isValidAvatar } from '@/lib/avatars'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { AccountError, acceptInvitation, authenticate, createUser, createWorkspace, passwordSchema, signupSchema } from '@/lib/auth/accounts'
import { SESSION_COOKIE, WORKSPACE_COOKIE, createSession, destroySession, requireUser, requireWorkspace, setActiveWorkspace } from '@/lib/auth/session'
import { maybeOne, withOwner, withTenant } from '@/lib/db'
import { loadSamplePack } from '@/lib/seed/packs'
import { env } from '@/lib/env'
import { type FormState, runAction, str } from '@/lib/actions'
import { hashPassword, hashToken, verifyPassword } from '@/lib/security/crypto'
import { audit } from '@/lib/services/audit'
import { recordSignIn } from '@/lib/services/account-events'

async function clientIp() {
  const h = await headers()
  return (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'local').trim().slice(0, 64)
}

function safeNext(next: string) {
  return next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard'
}

/** Welcome (first time) + "new sign-in" notifications. Never blocks sign-in. */
async function notifySignIn(userId: string) {
  try {
    const h = await headers()
    const ip = await clientIp()
    await withOwner((c) => recordSignIn(c, userId, { userAgent: h.get('user-agent'), ip }))
  } catch (err) {
    console.error('[auth] could not record sign-in notification', (err as Error).message)
  }
}

export async function loginAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const { email, password } = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) }).parse({ email: str(fd, 'email'), password: str(fd, 'password') })
    const ip = await clientIp()
    const userId = await authenticate(email, password, ip)
    await createSession(userId)
    await notifySignIn(userId)
    return { redirectTo: safeNext(str(fd, 'next')) }
  })
}

/**
 * "Explore the demo": signs in to the shared demo account (owner of every
 * demo workspace) without a password and starts the guided tour. Only when
 * demo logins are enabled (dev, or SHOW_DEMO_LOGINS=true).
 */
export async function exploreDemoAction(): Promise<FormState> {
  return runAction(async () => {
    if (!demoLoginsEnabled()) throw new AccountError('The demo is not available on this server.')
    const row = await withOwner((c) =>
      maybeOne<{ id: string; slug: string | null }>(
        c,
        `select u.id, (select w.slug from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = u.id and w.name = 'Analytics SaaS (Demo)' limit 1) as slug
         from users u where u.email = $1`,
        [demoExplorer.email],
      ),
    )
    if (!row?.slug) throw new AccountError('The demo workspaces have not been set up yet. Run npm run db:seed.')
    await createSession(row.id)
    await setActiveWorkspace(row.slug)
    return { redirectTo: '/dashboard?tour=1' }
  })
}

export async function signupAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const invite = str(fd, 'invite')
    if (env().ALLOW_SIGNUP !== 'true' && !invite) throw new AccountError('Sign-up is invite-only for this deployment.')
    const input = signupSchema.parse({
      name: str(fd, 'name'),
      email: str(fd, 'email'),
      password: str(fd, 'password'),
      workspaceName: invite ? 'invited' : str(fd, 'workspaceName'),
    })
    const result = await withOwner(async (c) => {
      const userId = await createUser(c, input)
      if (invite) return { userId, slug: (await acceptInvitation(c, invite, userId, input.email)).slug }
      return { userId, slug: (await createWorkspace(c, userId, input.workspaceName)).slug }
    })
    await createSession(result.userId)
    await setActiveWorkspace(result.slug)
    await notifySignIn(result.userId)
    return { redirectTo: '/dashboard' }
  })
}

export async function logoutAction() {
  await destroySession()
  redirect('/login')
}

export async function createWorkspaceAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const user = await requireUser()
    assertNotDemo(user, 'Creating workspaces')
    const name = z.string().trim().min(2).max(120).parse(str(fd, 'workspaceName'))
    const sample = z.enum(['', 'saas', 'ai-agent', 'pm-saas', 'billing']).parse(str(fd, 'sample'))
    const ws = await withOwner(async (c) => {
      const owned = await c.query<{ n: number }>(`select count(*)::int as n from memberships where user_id = $1 and role = 'owner'`, [user.id])
      if (owned.rows[0]!.n >= MAX_OWNED_WORKSPACES) throw new AccountError(`You can own up to ${MAX_OWNED_WORKSPACES} workspaces. Delete one or ask a teammate to create it.`)
      return createWorkspace(c, user.id, name)
    })
    if (sample) {
      const actor = { workspaceId: ws.id, userId: user.id }
      await withTenant(actor, (c) => loadSamplePack(c, actor, sample))
    }
    await withOwner((c) =>
      c.query(`insert into notifications (workspace_id, user_id, kind, title, body, link) values ($1, $2, 'workspace.created', $3, $4, '/dashboard')`, [
        ws.id,
        user.id,
        `Welcome to ${name}`,
        sample ? 'Your workspace is ready with sample data. AI drafts are being generated and will appear in the Review queue.' : 'Your new workspace is ready. Connect a source, invite teammates from Settings, or press D to log your first decision.',
      ]),
    )
    await setActiveWorkspace(ws.slug)
    return { redirectTo: '/dashboard' }
  })
}

const MAX_OWNED_WORKSPACES = 20

// ---------------------------------------------------------------------------
// Workspace management (owner / admin)
// ---------------------------------------------------------------------------

const workspaceDetailsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(''),
  product: z.string().trim().max(120).default(''),
  website: z
    .string()
    .trim()
    .max(200)
    .default('')
    .refine((v) => v === '' || /^https?:\/\/[^\s]+$/.test(v), 'Website must start with http:// or https://'),
  timezone: z.string().trim().max(60).default('Asia/Kolkata'),
  halfLifeDays: z.coerce.number().int().min(7).max(730),
  reviewCadenceDays: z.coerce.number().int().min(7).max(365),
})

export async function updateWorkspaceAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const ctx = await requireWorkspace('admin')
    const v = workspaceDetailsSchema.parse({
      name: str(fd, 'name'),
      description: str(fd, 'description'),
      product: str(fd, 'product'),
      website: str(fd, 'website'),
      timezone: str(fd, 'timezone') || 'Asia/Kolkata',
      halfLifeDays: str(fd, 'halfLifeDays'),
      reviewCadenceDays: str(fd, 'reviewCadenceDays'),
    })
    const t = { workspaceId: ctx.workspace.id, userId: ctx.user.id }
    await withTenant(t, async (c) => {
      await c.query(`update workspaces set name = $2, settings = settings || $3 where id = $1`, [
        ctx.workspace.id,
        v.name,
        { description: v.description, product: v.product, website: v.website, timezone: v.timezone, assumptionHalfLifeDays: v.halfLifeDays, reviewCadenceDays: v.reviewCadenceDays },
      ])
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'workspace.updated', entity: 'workspace', entityId: ctx.workspace.id })
    })
    revalidatePath('/', 'layout')
    return { message: 'Workspace details saved' }
  })
}

/** Owner only. Requires typing the workspace name. Deletes all workspace data (cascade). */
export async function deleteWorkspaceAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const ctx = await requireWorkspace('owner')
    assertNotDemo(ctx.user, 'Deleting a workspace')
    if (str(fd, 'confirm').trim() !== ctx.workspace.name) throw new AccountError('Type the workspace name exactly to confirm.')
    await withOwner(async (c) => {
      // Re-check ownership on the privileged connection; never trust the client.
      const own = await maybeOne(c, `select 1 from memberships where workspace_id = $1 and user_id = $2 and role = 'owner'`, [ctx.workspace.id, ctx.user.id])
      if (!own) throw new AccountError('Only an owner can delete this workspace.')
      await c.query(
        `insert into workspace_deletions (workspace_id, name, deleted_by, deleted_by_email, member_count, decision_count)
         select w.id, w.name, $2, $3, (select count(*) from memberships m where m.workspace_id = w.id), (select count(*) from decisions d where d.workspace_id = w.id)
         from workspaces w where w.id = $1`,
        [ctx.workspace.id, ctx.user.id, ctx.user.email],
      )
      await c.query(`delete from slack_installations where workspace_id = $1`, [ctx.workspace.id])
      await c.query(`delete from workspaces where id = $1`, [ctx.workspace.id])
      console.info(`[workspace] deleted "${ctx.workspace.name}" (${ctx.workspace.id}) by ${ctx.user.email}`)
    })
    ;(await cookies()).delete(WORKSPACE_COOKIE)
    revalidatePath('/', 'layout')
    return { redirectTo: ctx.memberships.length > 1 ? '/dashboard' : '/onboarding' }
  })
}

/** Leave a workspace you do not own (owners must transfer ownership first). */
export async function leaveWorkspaceAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const ctx = await requireWorkspace('viewer')
    assertNotDemo(ctx.user, 'Leaving a workspace')
    if (str(fd, 'confirm').trim() !== ctx.workspace.name) throw new AccountError('Type the workspace name exactly to confirm.')
    if (ctx.role === 'owner') {
      const owners = await withOwner((c) => c.query(`select count(*)::int as n from memberships where workspace_id = $1 and role = 'owner'`, [ctx.workspace.id]))
      if (owners.rows[0]!.n < 2) throw new AccountError('You are the only owner. Make someone else an owner first, or delete the workspace.')
    }
    await withOwner(async (c) => {
      await c.query(`delete from memberships where workspace_id = $1 and user_id = $2`, [ctx.workspace.id, ctx.user.id])
      await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'member.left', entity: 'membership', entityId: ctx.user.id })
    })
    ;(await cookies()).delete(WORKSPACE_COOKIE)
    revalidatePath('/', 'layout')
    return { redirectTo: ctx.memberships.length > 1 ? '/dashboard' : '/onboarding' }
  })
}

// ---------------------------------------------------------------------------
// Account (any signed-in user)
// ---------------------------------------------------------------------------

export async function updateProfileAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const user = await requireUser()
    assertNotDemo(user, 'Renaming the demo account')
    const name = z.string().trim().min(1).max(120).parse(str(fd, 'name'))
    await withOwner((c) => c.query(`update users set name = $2 where id = $1`, [user.id, name]))
    revalidatePath('/', 'layout')
    return { message: 'Profile updated' }
  })
}

/**
 * Set the signed-in user's profile picture: a generated avatar
 * (`style:<style>:<seed>`), an uploaded photo (data URL, resized in the
 * browser), or '' to go back to initials.
 */
export async function setAvatarAction(avatar: string): Promise<FormState> {
  return runAction(async () => {
    const user = await requireUser()
    assertNotDemo(user, 'Changing the demo account picture')
    const v = avatar.trim()
    if (v && !isValidAvatar(v)) throw new AccountError('That image is not supported. Use a PNG, JPEG or WebP photo under 200 KB, or pick an avatar.')
    await withOwner((c) => c.query(`update users set avatar = $2, avatar_updated_at = now() where id = $1`, [user.id, v || null]))
    revalidatePath('/', 'layout')
    return { message: v ? 'Profile picture updated' : 'Profile picture removed' }
  })
}

export async function changePasswordAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const user = await requireUser()
    assertNotDemo(user, 'Changing the password')
    const next = passwordSchema.parse(str(fd, 'newPassword'))
    if (next !== str(fd, 'confirmPassword')) throw new AccountError('The new passwords do not match.')
    const token = (await cookies()).get(SESSION_COOKIE)?.value ?? ''
    await withOwner(async (c) => {
      const row = await maybeOne<{ password_hash: string }>(c, `select password_hash from users where id = $1`, [user.id])
      if (!row || !(await verifyPassword(str(fd, 'currentPassword'), row.password_hash))) throw new AccountError('Your current password is incorrect.')
      await c.query(`update users set password_hash = $2 where id = $1`, [user.id, await hashPassword(next)])
      // Every other session is signed out; this one stays.
      await c.query(`delete from sessions where user_id = $1 and token_hash <> $2`, [user.id, hashToken(token)])
    })
    return { message: 'Password changed. Other devices were signed out.' }
  })
}

export async function signOutOtherSessionsAction(): Promise<FormState> {
  return runAction(async () => {
    const user = await requireUser()
    assertNotDemo(user, 'Signing out other sessions')
    const token = (await cookies()).get(SESSION_COOKIE)?.value ?? ''
    const r = await withOwner((c) => c.query(`delete from sessions where user_id = $1 and token_hash <> $2`, [user.id, hashToken(token)]))
    revalidatePath('/settings')
    return { message: r.rowCount ? `Signed out ${r.rowCount} other session${r.rowCount === 1 ? '' : 's'}` : 'No other active sessions' }
  })
}

export async function acceptInviteAction(_: FormState, fd: FormData): Promise<FormState> {
  return runAction(async () => {
    const user = await requireUser()
    const token = z.string().min(10).max(100).parse(str(fd, 'token'))
    const r = await withOwner((c) => acceptInvitation(c, token, user.id, user.email))
    await setActiveWorkspace(r.slug)
    return { redirectTo: '/dashboard' }
  })
}

export async function switchWorkspaceAction(fd: FormData) {
  const user = await requireUser()
  const slug = str(fd, 'slug')
  const ok = await withOwner((c) => c.query(`select 1 from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = $1 and w.slug = $2`, [user.id, slug]))
  if (ok.rowCount) await setActiveWorkspace(slug)
  redirect('/dashboard')
}

/** Client-callable workspace switch (dropdown). Membership is verified before switching. */
export async function switchWorkspaceTo(slug: string) {
  const user = await requireUser()
  const ok = await withOwner((c) => c.query(`select 1 from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = $1 and w.slug = $2`, [user.id, String(slug).slice(0, 60)]))
  if (ok.rowCount) await setActiveWorkspace(slug)
  redirect('/dashboard')
}
