import { NextResponse } from 'next/server'
import { STYLE_RE, renderAvatarSvg, type AvatarStyle } from '@/lib/avatars'
import { getSessionUser } from '@/lib/auth/session'
import { maybeOne, withOwner } from '@/lib/db'
import { isUuid } from '@/lib/validation'

/**
 * A user's profile picture. Only served to signed-in users who share a
 * workspace with that person (or to themselves). Cached privately; the
 * `?v=` version changes whenever the avatar does.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const me = await getSessionUser()
  if (!me || !isUuid(id)) return new NextResponse(null, { status: 404 })
  const row = await withOwner((c) =>
    maybeOne<{ avatar: string | null }>(
      c,
      `select u.avatar from users u where u.id = $1 and ($1 = $2 or exists (
         select 1 from memberships a join memberships b on a.workspace_id = b.workspace_id where a.user_id = $1 and b.user_id = $2))`,
      [id, me.id],
    ),
  )
  if (!row?.avatar) return new NextResponse(null, { status: 404 })
  const headers = { 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" }
  const style = STYLE_RE.exec(row.avatar)
  if (style) return new NextResponse(renderAvatarSvg(style[1] as AvatarStyle, style[2]!), { headers: { ...headers, 'content-type': 'image/svg+xml' } })
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(row.avatar)
  if (!m) return new NextResponse(null, { status: 404 })
  return new NextResponse(Buffer.from(m[2]!, 'base64'), { headers: { ...headers, 'content-type': m[1]! } })
}
