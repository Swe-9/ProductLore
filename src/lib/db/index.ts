import pg from 'pg'
import { env } from '@/lib/env'

export type Queryable = Pick<pg.PoolClient, 'query'>

declare global {
  var __productlorePool: pg.Pool | undefined
}

// Return Postgres DATE values as 'YYYY-MM-DD' strings and NUMERIC as numbers.
pg.types.setTypeParser(1082, (v) => v)
pg.types.setTypeParser(1700, (v) => Number(v))
pg.types.setTypeParser(20, (v) => Number(v))

export function pool(): pg.Pool {
  if (!globalThis.__productlorePool) {
    const e = env()
    globalThis.__productlorePool = new pg.Pool({
      connectionString: e.DATABASE_URL,
      max: e.DATABASE_POOL_MAX,
      // Never wait forever: for a free connection, or for a reply to a query.
      connectionTimeoutMillis: 15_000,
      query_timeout: e.DATABASE_QUERY_TIMEOUT_MS,
      ssl: e.DATABASE_SSL === 'disable' ? undefined : { rejectUnauthorized: e.DATABASE_SSL === 'require' },
      idleTimeoutMillis: 30_000,
    })
    // An idle connection dropped (e.g. the database restarted). The pool replaces it on next use.
    globalThis.__productlorePool.on('error', (err) => console.error(`[db] idle connection lost: ${err.message}`))
  }
  return globalThis.__productlorePool
}

export async function closePool() {
  const p = globalThis.__productlorePool
  globalThis.__productlorePool = undefined
  if (p) await p.end()
}

async function transaction<T>(setup: (c: pg.PoolClient) => Promise<void>, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect()
  // A checked-out client that loses its connection emits 'error'. Without a
  // listener Node treats that as an uncaught exception and the whole process
  // (web server or worker) exits. Record it instead; the query in flight fails
  // normally and the broken client is discarded below.
  let broken: Error | undefined
  const onError = (err: Error) => {
    broken = err
    console.error(`[db] connection lost during a transaction: ${err.message}`)
  }
  client.on('error', onError)
  try {
    await client.query('begin')
    await setup(client)
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (err) {
    // A timed-out query leaves the connection in an unknown state: discard it.
    if (/Query read timeout|Connection terminated/i.test((err as Error)?.message ?? '')) broken ??= err as Error
    if (!broken) await client.query('rollback').catch(() => undefined)
    throw err
  } finally {
    client.off('error', onError)
    // Passing an error destroys the client instead of returning it to the pool.
    client.release(broken)
  }
}

/**
 * Privileged transaction as the schema owner. Only for authentication,
 * migrations, seeding and job-queue bookkeeping - never for tenant data access
 * on behalf of a request.
 */
export function withOwner<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return transaction(async () => undefined, fn)
}

export interface TenantContext {
  workspaceId: string
  userId: string
}

/**
 * Request-scoped tenant transaction. Switches to the non-owner `productlore_app`
 * role so Postgres row-level security enforces workspace isolation and role
 * permissions for every statement executed inside `fn`.
 */
export function withTenant<T>(ctx: TenantContext, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return transaction(async (c) => {
    await c.query('set local role productlore_app')
    await c.query(`select set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)`, [ctx.workspaceId, ctx.userId])
  }, fn)
}

/** Background-job transaction scoped to exactly one workspace (`productlore_worker` role). */
export function withWorker<T>(workspaceId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return transaction(async (c) => {
    await c.query('set local role productlore_worker')
    await c.query(`select set_config('app.workspace_id', $1, true), set_config('app.user_id', '', true)`, [workspaceId])
  }, fn)
}

export async function one<T>(c: Queryable, sql: string, params: unknown[] = []): Promise<T> {
  const r = await c.query(sql, params)
  if (r.rows.length !== 1) throw new Error(`Expected one row, got ${r.rows.length}`)
  return r.rows[0] as T
}

export async function maybeOne<T>(c: Queryable, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await c.query(sql, params)
  return (r.rows[0] as T | undefined) ?? null
}

export async function many<T>(c: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await c.query(sql, params)
  return r.rows as T[]
}

export function toVectorLiteral(v: number[]): string {
  return `[${v.map((x) => (Number.isFinite(x) ? x.toFixed(6) : '0')).join(',')}]`
}
