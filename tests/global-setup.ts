/**
 * Boots an in-memory Postgres (PGlite + pgvector) on a free port, unless
 * TEST_DATABASE_URL points at an external server (e.g. the CI pgvector
 * service). Then resets, migrates and seeds the demo workspace and provides
 * the URL to test workers (see tests/setup-env.ts).
 */
import { createServer } from 'node:net'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      srv.close(() => (typeof addr === 'object' && addr ? resolve(addr.port) : reject(new Error('no port'))))
    })
  })
}

export default async function setup(project: TestProject) {
  process.env.SESSION_SECRET ??= 'test-session-secret-at-least-32-characters-long'
  process.env.ENCRYPTION_KEY ??= 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY='
  process.env.LLM_PROVIDER = 'local'
  process.env.EMBEDDING_PROVIDER = 'local'

  let url = process.env.TEST_DATABASE_URL
  let stop: (() => Promise<void>) | undefined
  if (!url) {
    const { startLocalPostgres } = await import('../scripts/pglite-server')
    const s = await startLocalPostgres({ dataDir: 'memory://', port: await freePort() })
    url = s.url
    stop = s.stop
  }
  process.env.DATABASE_URL = url
  project.provide('databaseUrl', url)

  const { migrate, resetDatabase } = await import('../src/lib/db/migrate')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  await resetDatabase(client)
  await migrate(client, () => undefined)
  await client.end()

  const { seedDemo } = await import('../src/lib/seed/seed')
  const { closePool } = await import('../src/lib/db')
  await seedDemo(() => undefined)
  await closePool()

  return async () => {
    if (stop) await stop()
  }
}
