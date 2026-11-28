/**
 * Zero-install local Postgres for development, tests and CI.
 *
 * Runs PGlite (Postgres 17 compiled to WASM) with the pgvector extension behind
 * a Postgres wire-protocol socket, so the app connects with the normal `pg`
 * driver exactly as it would to a managed Postgres. Production deployments
 * should point DATABASE_URL at a real Postgres 16+ server with pgvector.
 *
 *   npm run db:local                         # persistent, ./.pglite, port 54320
 *   PGLITE_DATA=memory:// PGLITE_PORT=54329 npm run db:local
 */
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

export async function startLocalPostgres(opts: { dataDir?: string; port?: number; host?: string } = {}) {
  const dataDir = opts.dataDir ?? process.env.PGLITE_DATA ?? './.pglite'
  const port = opts.port ?? Number(process.env.PGLITE_PORT ?? 54320)
  const host = opts.host ?? '127.0.0.1'
  const db = await PGlite.create(dataDir, { extensions: { vector } })
  const server = new PGLiteSocketServer({ db, port, host, maxConnections: 64 })
  await server.start()
  return {
    url: `postgres://postgres:postgres@${host}:${port}/postgres`,
    async stop() {
      await server.stop()
      await db.close()
    },
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()!)
if (isMain) {
  const s = await startLocalPostgres()
  console.log(`[pglite] Postgres (PGlite + pgvector) listening: ${s.url}`)
  const shutdown = async () => {
    await s.stop()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
