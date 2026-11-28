import { after } from 'next/server'
import { NextResponse } from 'next/server'
import { env } from '@/lib/env'
import { handleSlashCommand } from '@/lib/integrations/slack/commands'
import { verifySlackSignature } from '@/lib/integrations/slack/verify'

export const dynamic = 'force-dynamic'

/** Slack slash command endpoint (HTTP mode). Request URL: APP_URL/api/slack/commands */
export async function POST(req: Request) {
  const secret = env().SLACK_SIGNING_SECRET
  const raw = await req.text()
  if (!secret || !verifySlackSignature({ signingSecret: secret, timestamp: req.headers.get('x-slack-request-timestamp'), signature: req.headers.get('x-slack-signature'), rawBody: raw })) {
    return new NextResponse('invalid signature', { status: 401 })
  }
  const form = new URLSearchParams(raw)
  const result = await handleSlashCommand({
    team_id: form.get('team_id') ?? '',
    user_id: form.get('user_id') ?? '',
    channel_id: form.get('channel_id') ?? undefined,
    text: form.get('text') ?? '',
    trigger_id: form.get('trigger_id') ?? '',
    response_url: form.get('response_url') ?? undefined,
    command: form.get('command') ?? undefined,
  })
  if (result.followUp) after(result.followUp)
  return result.ack ? NextResponse.json(result.ack) : new NextResponse(null, { status: 200 })
}
