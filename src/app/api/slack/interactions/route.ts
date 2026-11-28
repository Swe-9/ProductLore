import { after } from 'next/server'
import { NextResponse } from 'next/server'
import { env } from '@/lib/env'
import { handleInteraction } from '@/lib/integrations/slack/commands'
import { verifySlackSignature } from '@/lib/integrations/slack/verify'

export const dynamic = 'force-dynamic'

/** Slack interactivity endpoint (buttons, shortcuts, modals). Request URL: APP_URL/api/slack/interactions */
export async function POST(req: Request) {
  const secret = env().SLACK_SIGNING_SECRET
  const raw = await req.text()
  if (!secret || !verifySlackSignature({ signingSecret: secret, timestamp: req.headers.get('x-slack-request-timestamp'), signature: req.headers.get('x-slack-signature'), rawBody: raw })) {
    return new NextResponse('invalid signature', { status: 401 })
  }
  let payload: Parameters<typeof handleInteraction>[0]
  try {
    payload = JSON.parse(new URLSearchParams(raw).get('payload') ?? '')
  } catch {
    return new NextResponse('bad payload', { status: 400 })
  }
  const result = await handleInteraction(payload)
  if (result.followUp) after(result.followUp)
  return result.ack ? NextResponse.json(result.ack) : new NextResponse(null, { status: 200 })
}
