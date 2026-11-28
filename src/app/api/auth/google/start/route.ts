import { NextResponse } from 'next/server'
import { GOOGLE_LOGIN_COOKIE, googleLoginEnabled, startGoogleLogin } from '@/lib/auth/google-login'
import { env } from '@/lib/env'

export const dynamic = 'force-dynamic'

/** Starts "Continue with Google". Query: mode=signup|login, workspace, invite, next. */
export async function GET(req: Request) {
  const url = new URL(req.url)
  const base = env().APP_URL
  const mode = url.searchParams.get('mode') === 'signup' ? 'signup' : 'login'
  if (!googleLoginEnabled()) return NextResponse.redirect(new URL(`/${mode}?error=google-not-configured`, base))
  const { url: to, cookie } = startGoogleLogin({
    mode,
    next: url.searchParams.get('next') ?? undefined,
    workspaceName: url.searchParams.get('workspace') ?? undefined,
    invite: url.searchParams.get('invite') ?? undefined,
  })
  const res = NextResponse.redirect(to)
  res.cookies.set(GOOGLE_LOGIN_COOKIE, cookie, { httpOnly: true, sameSite: 'lax', secure: env().NODE_ENV === 'production', path: '/api/auth/google', maxAge: 600 })
  return res
}
