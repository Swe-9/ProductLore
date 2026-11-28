import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { acceptInvitation } from '@/lib/auth/accounts'
import { GOOGLE_LOGIN_COOKIE, GoogleLoginError, exchangeGoogleCode, readGoogleLoginState, resolveGoogleUser } from '@/lib/auth/google-login'
import { createSession, setActiveWorkspace } from '@/lib/auth/session'
import { withOwner } from '@/lib/db'
import { env } from '@/lib/env'
import { recordSignIn } from '@/lib/services/account-events'

export const dynamic = 'force-dynamic'

/** Google redirects here. Verifies state (cookie-bound), PKCE and the ID token, then signs the user in. */
export async function GET(req: Request) {
  const url = new URL(req.url)
  const base = env().APP_URL
  const jar = await cookies()
  const state = readGoogleLoginState(jar.get(GOOGLE_LOGIN_COOKIE)?.value, url.searchParams.get('state'))
  jar.delete({ name: GOOGLE_LOGIN_COOKIE, path: '/api/auth/google' })
  const back = (mode: string, msg: string) => NextResponse.redirect(new URL(`/${mode === 'signup' ? 'signup' : 'login'}?error=${encodeURIComponent(msg)}`, base))
  if (!state) return back('login', 'google-expired')
  if (url.searchParams.get('error')) return back(state.mode, 'google-cancelled')
  const code = url.searchParams.get('code')
  if (!code || code.length > 2000) return back(state.mode, 'google-failed')
  try {
    const claims = await exchangeGoogleCode(code, state)
    const r = await resolveGoogleUser(claims, state)
    let slug = r.slug
    if (state.invite) slug = (await withOwner((c) => acceptInvitation(c, state.invite!, r.userId, claims.email.toLowerCase()))).slug
    await createSession(r.userId)
    if (slug) await setActiveWorkspace(slug)
    try {
      await withOwner((c) => recordSignIn(c, r.userId, { userAgent: req.headers.get('user-agent'), ip: (req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'local').trim() }))
    } catch {
      // Sign-in notifications are best effort.
    }
    return NextResponse.redirect(new URL(r.created ? '/dashboard' : state.next, base))
  } catch (err) {
    console.error('[auth] google sign-in failed', (err as Error).message)
    return back(state.mode, err instanceof GoogleLoginError ? (err as Error).message.slice(0, 200) : 'google-failed')
  }
}
