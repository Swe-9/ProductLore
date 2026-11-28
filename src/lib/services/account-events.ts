/**
 * Account notifications created at sign-in:
 *  - "Welcome to Productlore" once per user and workspace (onboarding)
 *  - "New sign-in to your account" on every sign-in, with device and IP,
 *    so users can spot a login they did not make (like GitHub or Google)
 * Notifications are per workspace in the data model, so they are written to
 * each workspace the user belongs to. Old sign-in notices are pruned.
 */
import { type Queryable, many } from '@/lib/db'

const KEEP_SIGNIN_NOTICES = 5

/** Very small user-agent summary: "Chrome on macOS". Never trusted for security decisions. */
export function describeDevice(ua: string | null | undefined): string {
  if (!ua) return 'an unknown device'
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|undici/i.test(ua) ? 'a script' : 'a browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null
  return os ? `${browser} on ${os}` : browser
}

export async function recordSignIn(c: Queryable, userId: string, info: { userAgent: string | null; ip: string; at?: Date }) {
  const memberships = await many<{ workspace_id: string; name: string }>(
    c,
    `select m.workspace_id, w.name from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = $1 order by w.created_at`,
    [userId],
  )
  if (memberships.length === 0) return
  const first = await c.query(`select 1 from notifications where user_id = $1 and kind = 'account.welcome' limit 1`, [userId])
  const device = describeDevice(info.userAgent)
  const ip = ['::1', '127.0.0.1', '::ffff:127.0.0.1', 'local'].includes(info.ip) ? 'this computer (localhost)' : `IP ${info.ip}`
  const when = (info.at ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
  for (const m of memberships) {
    if (!first.rowCount) {
      await c.query(
        `insert into notifications (workspace_id, user_id, kind, title, body, link) values ($1, $2, 'account.welcome', $3, $4, '/dashboard')`,
        [
          m.workspace_id,
          userId,
          'Welcome to Productlore',
          `You're in ${m.name}. Start with the Get started checklist, ask a “why did we…?” question, or press D to log a decision.`,
        ],
      )
    }
    await c.query(
      `insert into notifications (workspace_id, user_id, kind, title, body, link) values ($1, $2, 'account.signin', $3, $4, '/settings#account')`,
      [m.workspace_id, userId, 'New sign-in to your account', `Signed in from ${device} (${ip}) on ${when} IST. If this wasn't you, sign out all sessions in Settings and change your password.`],
    )
    await c.query(
      `delete from notifications where id in (
         select id from notifications where workspace_id = $1 and user_id = $2 and kind = 'account.signin'
         order by created_at desc offset $3)`,
      [m.workspace_id, userId, KEEP_SIGNIN_NOTICES],
    )
  }
}
