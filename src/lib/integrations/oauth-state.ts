/**
 * Signed, single-use OAuth `state` values binding a provider callback to the
 * workspace + user that started the flow (CSRF / account-mixup protection).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { withOwner } from '@/lib/db'
import { env } from '@/lib/env'

interface StatePayload {
  p: 'google' | 'slack'
  ws: string
  uid: string
  n: string
  exp: number
}

const sign = (data: string) => createHmac('sha256', env().SESSION_SECRET).update(`oauth:${data}`).digest('base64url')

export async function createOAuthState(provider: StatePayload['p'], workspaceId: string, userId: string): Promise<string> {
  const payload: StatePayload = { p: provider, ws: workspaceId, uid: userId, n: randomBytes(16).toString('base64url'), exp: Date.now() + 10 * 60_000 }
  await withOwner((c) => c.query(`insert into oauth_nonces (nonce, expires_at) values ($1, to_timestamp($2 / 1000.0))`, [payload.n, payload.exp]))
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${data}.${sign(data)}`
}

/** Returns the payload if the state is authentic, unexpired, unused and was started by `userId`. */
export async function consumeOAuthState(state: string | null, provider: StatePayload['p'], userId: string): Promise<StatePayload | null> {
  if (!state || state.length > 2000) return null
  const [data, sig] = state.split('.')
  if (!data || !sig) return null
  const expected = Buffer.from(sign(data))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  let payload: StatePayload
  try {
    payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as StatePayload
  } catch {
    return null
  }
  if (payload.p !== provider || payload.uid !== userId || payload.exp < Date.now()) return null
  const used = await withOwner((c) => c.query(`delete from oauth_nonces where nonce = $1 and expires_at > now() returning nonce`, [payload.n]))
  return used.rowCount ? payload : null
}
