import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Verifies a Slack request signature (HTTP mode).
 * https://docs.slack.dev/authentication/verifying-requests-from-slack
 */
export function verifySlackSignature(opts: { signingSecret: string; timestamp: string | null; signature: string | null; rawBody: string; now?: number }): boolean {
  const { signingSecret, timestamp, signature, rawBody } = opts
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false
  const now = Math.floor((opts.now ?? Date.now()) / 1000)
  if (Math.abs(now - Number(timestamp)) > 60 * 5) return false // replay protection
  const expected = `v0=${createHmac('sha256', signingSecret).update(`v0:${timestamp}:${rawBody}`).digest('hex')}`
  const a = Buffer.from(expected)
  const b = Buffer.from(signature)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function signSlackRequest(signingSecret: string, rawBody: string, timestamp = Math.floor(Date.now() / 1000)) {
  return { timestamp: String(timestamp), signature: `v0=${createHmac('sha256', signingSecret).update(`v0:${timestamp}:${rawBody}`).digest('hex')}` }
}
