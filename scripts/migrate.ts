import pg from 'pg'
import { migrate, resetDatabase } from '../src/lib/db/migrate'

const url = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54320/postgres'
const ssl =
  process.env.DATABASE_SSL === 'require'
    ? { rejectUnauthorized: true }
    : process.env.DATABASE_SSL === 'no-verify'
      ? { rejectUnauthorized: false }
      : undefined
const client = new pg.Client({ connectionString: url, ssl })
await client.connect()
try {
  if (process.argv.includes('--reset')) {
    if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database')
    await resetDatabase(client)
    console.log('[migrate] database reset')
  }
  const ran = await migrate(client)
  console.log(ran.length ? `[migrate] ${ran.length} migration(s) applied` : '[migrate] up to date')
} finally {
  await client.end()
}
