import { NextResponse } from 'next/server'
import { getWorkspaceContext, hasRole } from '@/lib/auth/session'
import { isDemoExplorer } from '@/lib/auth/demo'
import { env } from '@/lib/env'
import { googleAuthorizeUrl, googleEnabled, slackAuthorizeUrl, slackOAuthEnabled } from '@/lib/integrations/manage'
import { createOAuthState } from '@/lib/integrations/oauth-state'

export const dynamic = 'force-dynamic'

/** Starts an OAuth flow for the current workspace (admins only). */
export async function GET(_req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params
  const base = env().APP_URL
  const ctx = await getWorkspaceContext()
  if (!ctx) return NextResponse.redirect(new URL('/login', base))
  if (!hasRole(ctx.role, 'admin')) return NextResponse.redirect(new URL('/sources/connect?error=admin', base))
  if (isDemoExplorer(ctx.user.email)) return NextResponse.redirect(new URL('/sources/connect?error=demo', base))
  if (provider === 'google') {
    if (!googleEnabled()) return NextResponse.redirect(new URL('/sources/connect?error=google-not-configured', base))
    return NextResponse.redirect(googleAuthorizeUrl(await createOAuthState('google', ctx.workspace.id, ctx.user.id)))
  }
  if (provider === 'slack') {
    if (!slackOAuthEnabled()) return NextResponse.redirect(new URL('/sources/connect?error=slack-oauth-not-configured', base))
    return NextResponse.redirect(slackAuthorizeUrl(await createOAuthState('slack', ctx.workspace.id, ctx.user.id)))
  }
  return new NextResponse('Unknown provider', { status: 404 })
}
