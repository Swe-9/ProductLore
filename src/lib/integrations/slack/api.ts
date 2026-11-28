import { env } from '@/lib/env'

export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
  ) {
    super(`Slack ${method} failed: ${code}`)
  }
}

/** Calls a Slack Web API method with a bot (xoxb) or app (xapp) token. */
export async function slackApi<T = Record<string, unknown>>(method: string, token: string, body: Record<string, unknown> = {}, opts: { form?: boolean } = {}): Promise<T & { ok: true }> {
  const url = `${env().SLACK_API_BASE}/${method}`
  const init: RequestInit = { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${token}` } }
  if (opts.form) {
    init.headers = { ...init.headers, 'content-type': 'application/x-www-form-urlencoded' }
    init.body = new URLSearchParams(Object.entries(body).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))
  } else {
    init.headers = { ...init.headers, 'content-type': 'application/json; charset=utf-8' }
    init.body = JSON.stringify(body)
  }
  const res = await fetch(url, init)
  if (res.status === 429) throw new SlackApiError(method, `rate_limited (retry after ${res.headers.get('retry-after') ?? '?'}s)`)
  const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as { ok: boolean; error?: string }
  if (!json.ok) throw new SlackApiError(method, json.error ?? 'unknown_error')
  return json as T & { ok: true }
}

/** GET-style methods (history, replies, list) take query parameters. */
export async function slackGet<T = Record<string, unknown>>(method: string, token: string, params: Record<string, string | undefined>): Promise<T & { ok: true }> {
  const url = new URL(`${env().SLACK_API_BASE}/${method}`)
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v)
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) })
  if (res.status === 429) throw new SlackApiError(method, `rate_limited (retry after ${res.headers.get('retry-after') ?? '?'}s)`)
  const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as { ok: boolean; error?: string }
  if (!json.ok) throw new SlackApiError(method, json.error ?? 'unknown_error')
  return json as T & { ok: true }
}

/** Posts to a response_url (slash commands / interactions); no token needed. */
export async function respond(responseUrl: string, body: Record<string, unknown>) {
  if (!/^https:\/\/hooks\.slack\.com\//.test(responseUrl) && !responseUrl.startsWith(env().SLACK_API_BASE)) return
  await fetch(responseUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
}
