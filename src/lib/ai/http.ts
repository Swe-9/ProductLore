import { env } from '@/lib/env'
import { ProviderError } from './types'

/** POST JSON with timeout; classifies failures as retryable (429/5xx/network) or not. */
export async function fetchJson<T>(url: string, opts: { body: unknown; headers?: Record<string, string> }): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), env().LLM_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...opts.headers },
      body: JSON.stringify(opts.body),
      signal: controller.signal,
    })
  } catch (err) {
    throw new ProviderError(`Provider request failed: ${(err as Error).message}`, true)
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 500)
    throw new ProviderError(`Provider HTTP ${res.status}: ${text}`, res.status === 429 || res.status >= 500)
  }
  return (await res.json()) as T
}
