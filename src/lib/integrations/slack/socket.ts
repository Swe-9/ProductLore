/**
 * Slack Socket Mode client (runs in the worker). Lets `/decision`, the message
 * shortcut and modals work without a public URL - ideal for local development
 * and private deployments. Requires SLACK_APP_TOKEN (xapp-..., connections:write).
 * https://docs.slack.dev/apis/events-api/using-socket-mode
 */
import { env } from '@/lib/env'
import { type SlackResult, type SlashPayload, handleInteraction, handleSlashCommand } from './commands'

interface Envelope {
  envelope_id?: string
  type: 'hello' | 'disconnect' | 'slash_commands' | 'interactive' | 'events_api'
  payload?: unknown
  reason?: string
}

/** Pure dispatch, exported for tests: returns the ack payload and follow-up work. */
export async function dispatchEnvelope(env_: Envelope): Promise<SlackResult> {
  if (env_.type === 'slash_commands') return handleSlashCommand(env_.payload as SlashPayload)
  if (env_.type === 'interactive') return handleInteraction(env_.payload as Parameters<typeof handleInteraction>[0])
  return {}
}

export function startSocketMode(log: (m: string) => void = console.log): { stop: () => void } {
  const appToken = env().SLACK_APP_TOKEN
  let stopped = false
  let ws: WebSocket | null = null
  let backoff = 1000

  const connect = async () => {
    if (stopped || !appToken) return
    try {
      const res = await fetch(`${env().SLACK_API_BASE}/apps.connections.open`, {
        method: 'POST',
        headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(15_000),
      })
      const j = (await res.json()) as { ok: boolean; url?: string; error?: string }
      if (!j.ok || !j.url) throw new Error(j.error ?? `HTTP ${res.status}`)
      ws = new WebSocket(j.url)
      ws.addEventListener('open', () => {
        backoff = 1000
        log('[slack] Socket Mode connected')
      })
      ws.addEventListener('message', (ev) => {
        let envelope: Envelope
        try {
          envelope = JSON.parse(String(ev.data)) as Envelope
        } catch {
          return
        }
        if (envelope.type === 'disconnect') {
          ws?.close()
          return
        }
        if (!envelope.envelope_id) return
        const id = envelope.envelope_id
        dispatchEnvelope(envelope)
          .catch((err) => {
            log(`[slack] handler error: ${(err as Error).message}`)
            return { ack: { response_type: 'ephemeral', text: 'Productlore hit an error handling that. Please try again.' } } as SlackResult
          })
          .then((result) => {
            ws?.send(JSON.stringify(result.ack ? { envelope_id: id, payload: result.ack } : { envelope_id: id }))
            return result.followUp?.()
          })
          .catch((err) => log(`[slack] follow-up error: ${(err as Error).message}`))
      })
      ws.addEventListener('close', () => {
        ws = null
        if (!stopped) setTimeout(connect, backoff)
      })
      ws.addEventListener('error', () => undefined)
    } catch (err) {
      log(`[slack] Socket Mode connection failed: ${(err as Error).message}; retrying in ${backoff / 1000}s`)
      setTimeout(connect, backoff)
      backoff = Math.min(backoff * 2, 60_000)
    }
  }
  void connect()
  return {
    stop() {
      stopped = true
      ws?.close()
    },
  }
}
