/**
 * "Continue with Google" (OpenID Connect, authorization-code flow).
 *
 * Uses the same Google OAuth web client as the Drive connector
 * (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) with the redirect URI
 * APP_URL/api/auth/google/callback. Only the `openid email profile` scopes are
 * requested; Productlore never gets access to the user's Drive through sign-in.
 *
 * Security:
 *  - signed, single-use, 10-minute `state` (CSRF) bound to a browser cookie
 *  - PKCE (S256) and a nonce checked inside the ID token
 *  - the ID token comes straight from Google's token endpoint over TLS
 *    (server-to-server), and iss / aud / exp / email_verified are checked
 *  - an existing account is linked only when Google reports the email as
 *    verified; after that the stable Google `sub` is used, never the email
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { maybeOne, withOwner } from '@/lib/db'
import { env } from '@/lib/env'

export const GOOGLE_LOGIN_COOKIE = 'productlore_g_login'

/** User-facing messages for ?error= codes on /login and /signup. */
export const AUTH_ERRORS: Record<string, string> = {
  'google-not-configured': 'Google sign-in is not set up on this server yet. An admin needs to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
  'google-expired': 'The Google sign-in took too long or was opened in another browser. Please try again.',
  'google-cancelled': 'Google sign-in was cancelled.',
  'google-failed': 'Google sign-in failed. Please try again.',
}

export function googleLoginEnabled(): boolean {
  const e = env()
  return Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET)
}

export function googleLoginRedirectUri(): string {
  return `${env().APP_URL}/api/auth/google/callback`
}

const b64url = (b: Buffer) => b.toString('base64url')
const sign = (data: string) => createHmac('sha256', env().SESSION_SECRET).update(`google-login:${data}`).digest('base64url')

interface LoginState {
  /** Where to go after sign-in (validated relative path). */
  next: string
  /** "signup" lets a brand-new Google user create a workspace. */
  mode: 'login' | 'signup'
  workspaceName?: string
  invite?: string
  nonce: string
  verifier: string
  exp: number
}

/** Returns the Google authorization URL and the cookie value that binds the flow to this browser. */
export function startGoogleLogin(opts: { next?: string; mode: 'login' | 'signup'; workspaceName?: string; invite?: string }): { url: string; cookie: string } {
  const e = env()
  const state: LoginState = {
    next: opts.next && opts.next.startsWith('/') && !opts.next.startsWith('//') ? opts.next : '/dashboard',
    mode: opts.mode,
    workspaceName: opts.workspaceName?.slice(0, 120),
    invite: opts.invite?.slice(0, 100),
    nonce: b64url(randomBytes(16)),
    verifier: b64url(randomBytes(32)),
    exp: Date.now() + 10 * 60_000,
  }
  const data = b64url(Buffer.from(JSON.stringify(state)))
  const cookie = `${data}.${sign(data)}`
  const u = new URL(e.GOOGLE_AUTH_URL)
  u.searchParams.set('client_id', e.GOOGLE_CLIENT_ID!)
  u.searchParams.set('redirect_uri', googleLoginRedirectUri())
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', 'openid email profile')
  u.searchParams.set('state', sign(cookie).slice(0, 32))
  u.searchParams.set('nonce', state.nonce)
  u.searchParams.set('code_challenge', b64url(createHash('sha256').update(state.verifier).digest()))
  u.searchParams.set('code_challenge_method', 'S256')
  u.searchParams.set('prompt', 'select_account')
  return { url: u.toString(), cookie }
}

/** Verifies the callback against the browser cookie and returns the decoded flow state. */
export function readGoogleLoginState(cookie: string | undefined, stateParam: string | null): LoginState | null {
  if (!cookie || !stateParam || cookie.length > 4000) return null
  const expectedState = Buffer.from(sign(cookie).slice(0, 32))
  const given = Buffer.from(stateParam)
  if (expectedState.length !== given.length || !timingSafeEqual(expectedState, given)) return null
  const [data, sig] = cookie.split('.')
  if (!data || !sig) return null
  const a = Buffer.from(sign(data))
  const b = Buffer.from(sig)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const s = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as LoginState
    return s.exp > Date.now() ? s : null
  } catch {
    return null
  }
}

const idTokenClaims = z.object({
  iss: z.enum(['https://accounts.google.com', 'accounts.google.com']),
  aud: z.string(),
  sub: z.string().min(1).max(255),
  email: z.string().email(),
  email_verified: z.boolean(),
  name: z.string().max(200).optional(),
  nonce: z.string().optional(),
  exp: z.number(),
})

export class GoogleLoginError extends Error {}

/** Exchanges the code and returns verified identity claims. */
export async function exchangeGoogleCode(code: string, state: LoginState): Promise<z.infer<typeof idTokenClaims>> {
  const e = env()
  const res = await fetch(e.GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: e.GOOGLE_CLIENT_ID!, client_secret: e.GOOGLE_CLIENT_SECRET!, redirect_uri: googleLoginRedirectUri(), grant_type: 'authorization_code', code_verifier: state.verifier }),
  })
  const tok = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string }
  if (!res.ok || !tok.id_token) throw new GoogleLoginError(`Google sign-in failed (${tok.error_description ?? tok.error ?? res.status}).`)
  const payload = tok.id_token.split('.')[1]
  if (!payload) throw new GoogleLoginError('Google returned an invalid ID token.')
  const claims = idTokenClaims.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')))
  if (claims.aud !== e.GOOGLE_CLIENT_ID) throw new GoogleLoginError('ID token was issued for a different app.')
  if (claims.exp * 1000 < Date.now()) throw new GoogleLoginError('ID token expired. Please try again.')
  if (claims.nonce !== state.nonce) throw new GoogleLoginError('Sign-in request did not match. Please try again.')
  if (!claims.email_verified) throw new GoogleLoginError('Your Google email address is not verified.')
  return claims
}

/**
 * Finds or creates the Productlore user for a Google identity.
 * Returns the user and, for brand-new accounts, the slug of their new workspace.
 */
export async function resolveGoogleUser(claims: { sub: string; email: string; name?: string }, state: LoginState): Promise<{ userId: string; created: boolean; slug?: string }> {
  const email = claims.email.toLowerCase()
  return withOwner(async (c) => {
    const linked = await maybeOne<{ user_id: string }>(c, `select user_id from user_identities where provider = 'google' and subject = $1`, [claims.sub])
    if (linked) return { userId: linked.user_id, created: false }
    const existing = await maybeOne<{ id: string }>(c, `select id from users where email = $1`, [email])
    if (existing) {
      await c.query(`insert into user_identities (provider, subject, user_id, email) values ('google', $1, $2, $3) on conflict do nothing`, [claims.sub, existing.id, email])
      return { userId: existing.id, created: false }
    }
    if (env().ALLOW_SIGNUP !== 'true' && !state.invite) throw new GoogleLoginError('Sign-up is invite-only for this deployment. Ask a teammate for an invitation.')
    // No password: a random, unusable one is stored; the user can set a real one later via "Forgot password"/Settings.
    const userId = await createUser(c, { name: (claims.name || email.split('@')[0]!).slice(0, 120), email, password: `G!${randomBytes(24).toString('base64url')}` })
    await c.query(`insert into user_identities (provider, subject, user_id, email) values ('google', $1, $2, $3)`, [claims.sub, userId, email])
    if (state.invite) return { userId, created: true }
    const wsName = (state.workspaceName || `${(claims.name || email.split('@')[0]!).split(' ')[0]}'s workspace`).slice(0, 120)
    const ws = await createWorkspace(c, userId, wsName.length >= 2 ? wsName : 'My workspace')
    return { userId, created: true, slug: ws.slug }
  })
}
