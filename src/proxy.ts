import { type NextRequest, NextResponse } from 'next/server'

const PUBLIC = ['/login', '/signup', '/invite', '/explore', '/share', '/api/health', '/api/slack', '/api/auth/google', '/api/jobs/run', '/robots.txt', '/icon.svg', '/favicon.ico']

/**
 * Optimistic auth gate: unauthenticated requests to app pages go to /login.
 * Real authorization (session validity, membership, role) is enforced on the
 * server for every request and by Postgres RLS.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next()
  if (!req.cookies.get('productlore_session')) {
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname)}`
    return NextResponse.redirect(url)
  }
  return NextResponse.next()
}

export const config = {
  // Static files (icons, images, fonts) are public and never redirected to /login.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)'],
}
