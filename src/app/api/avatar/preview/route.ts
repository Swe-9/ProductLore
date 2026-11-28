import { NextResponse } from 'next/server'
import { STYLE_RE, renderAvatarSvg, type AvatarStyle } from '@/lib/avatars'
import { getSessionUser } from '@/lib/auth/session'

/** Renders a generated avatar choice for the picker (`?a=style:<style>:<seed>`). */
export async function GET(req: Request) {
  if (!(await getSessionUser())) return new NextResponse(null, { status: 401 })
  const m = STYLE_RE.exec(new URL(req.url).searchParams.get('a') ?? '')
  if (!m) return new NextResponse(null, { status: 400 })
  return new NextResponse(renderAvatarSvg(m[1] as AvatarStyle, m[2]!), {
    headers: { 'content-type': 'image/svg+xml', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" },
  })
}
