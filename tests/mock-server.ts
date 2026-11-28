/** Tiny programmable HTTP server that impersonates Slack / Google / Gemini APIs in tests. */
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Recorded {
  method: string
  path: string
  query: URLSearchParams
  headers: IncomingMessage['headers']
  body: string
  json: unknown
  form: URLSearchParams | null
}

type Handler = (req: Recorded) => { status?: number; json?: unknown; text?: string } | Promise<{ status?: number; json?: unknown; text?: string }>

export async function startMockServer() {
  const routes = new Map<string, Handler>()
  const requests: Recorded[] = []
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const ch of req) chunks.push(ch as Buffer)
    const body = Buffer.concat(chunks).toString('utf8')
    const url = new URL(req.url ?? '/', 'http://x')
    const ct = req.headers['content-type'] ?? ''
    let json: unknown = null
    try {
      json = ct.includes('json') && body ? JSON.parse(body) : null
    } catch {
      json = null
    }
    const rec: Recorded = { method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, headers: req.headers, body, json, form: ct.includes('urlencoded') ? new URLSearchParams(body) : null }
    requests.push(rec)
    const handler = routes.get(`${rec.method} ${rec.path}`) ?? routes.get(`* ${rec.path}`) ?? [...routes.entries()].find(([k]) => k.endsWith('*') && `${rec.method} ${rec.path}`.startsWith(k.slice(0, -1)))?.[1]
    if (!handler) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: `no mock for ${rec.method} ${rec.path}` }))
      return
    }
    const out = await handler(rec)
    res.writeHead(out.status ?? 200, { 'content-type': out.text !== undefined ? 'text/plain' : 'application/json' })
    res.end(out.text !== undefined ? out.text : JSON.stringify(out.json ?? {}))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base,
    requests,
    /** key: "POST /path", "* /path" (any method) or a prefix ending in "*". */
    on(key: string, h: Handler) {
      routes.set(key, h)
    },
    calls(path: string) {
      return requests.filter((r) => r.path === path)
    },
    reset() {
      requests.length = 0
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  }
}
