import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth/session'
import { env } from '@/lib/env'
import { IntegrationError, completeGoogleConnect, exchangeSlackCode, saveSlackInstallation } from '@/lib/integrations/manage'
import { consumeOAuthState } from '@/lib/integrations/oauth-state'

export const dynamic = 'force-dynamic'

/**
 * OAuth callback. The signed, single-use state must have been issued to the
 * same signed-in user; the workspace comes from the state, and admin rights are
 * re-checked by RLS when the connector is written.
 */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params
  const url = new URL(req.url)
  const base = env().APP_URL
  const fail = (code: string) => NextResponse.redirect(new URL(`/sources/connect?error=${encodeURIComponent(code)}`, base))
  if (provider !== 'google' && provider !== 'slack') return new NextResponse('Unknown provider', { status: 404 })
  const user = await getSessionUser()
  if (!user) return NextResponse.redirect(new URL('/login', base))
  if (url.searchParams.get('error')) return fail(`${provider}-denied`)
  const state = await consumeOAuthState(url.searchParams.get('state'), provider, user.id)
  if (!state) return fail('invalid-state')
  const code = url.searchParams.get('code')
  if (!code || code.length > 1000) return fail('missing-code')
  const ctx = { workspaceId: state.ws, userId: user.id }
  try {
    if (provider === 'google') {
      const id = await completeGoogleConnect(ctx, code)
      return NextResponse.redirect(new URL(`/sources/connectors/${id}?connected=1`, base))
    }
    const id = await saveSlackInstallation(ctx, await exchangeSlackCode(code))
    return NextResponse.redirect(new URL(`/sources/connectors/${id}?connected=1`, base))
  } catch (err) {
    console.error(`[oauth] ${provider} callback failed`, (err as Error).message)
    return fail(err instanceof IntegrationError ? (err as Error).message.slice(0, 200) : `${provider}-failed`)
  }
}
