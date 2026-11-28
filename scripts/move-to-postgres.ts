/**
 * One-time move from the zero-install PGlite database to real Postgres.
 *
 *   SOURCE_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54320/postgres \
 *   DATABASE_URL=postgres://postgres@127.0.0.1:54410/productlore \
 *   node --import tsx scripts/move-to-postgres.ts
 *
 * The target is migrated with the normal migrations first (same schema, same
 * roles and row-level security), then every table's rows are copied in
 * foreign-key order with triggers disabled, so audit and delete-log triggers
 * do not fire twice. Identity sequences are advanced past the copied rows.
 * Refuses to run if the target already has workspaces.
 */
import pg from 'pg'
import { migrate } from '../src/lib/db/migrate'

const source = process.env.SOURCE_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54320/postgres'
const target = process.env.DATABASE_URL
if (!target || target === source) throw new Error('Set DATABASE_URL to the new Postgres database (different from SOURCE_DATABASE_URL).')

const src = new pg.Client({ connectionString: source })
const dst = new pg.Client({ connectionString: target })
await src.connect()
await dst.connect()
await migrate(dst, (m) => console.log(m))

const busy = await dst.query<{ n: number }>(`select count(*)::int as n from workspaces`)
if (busy.rows[0]!.n > 0) throw new Error('The target database already has workspaces; refusing to overwrite it.')

// Tables in dependency order (parents first), from the target's foreign keys.
const tables = (
  await dst.query<{ t: string }>(`select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'schema_migrations'`)
).rows.map((r) => r.t)
const deps = new Map(tables.map((t) => [t, new Set<string>()]))
for (const r of (
  await dst.query<{ child: string; parent: string }>(
    `select cl.relname as child, pl.relname as parent from pg_constraint k join pg_class cl on cl.oid = k.conrelid join pg_class pl on pl.oid = k.confrelid
     join pg_namespace n on n.oid = cl.relnamespace where k.contype = 'f' and n.nspname = 'public' and cl.relname <> pl.relname`,
  )
).rows)
  deps.get(r.child)?.add(r.parent)
const order: string[] = []
const visit = (t: string, seen = new Set<string>()) => {
  if (order.includes(t) || seen.has(t)) return
  seen.add(t)
  for (const p of deps.get(t) ?? []) visit(p, seen)
  order.push(t)
}
for (const t of tables) visit(t)

await dst.query('begin')
// Skip the app's audit/guard triggers while loading copied rows. Managed Postgres
// (Neon, RDS) does not allow session_replication_role, but the table owner may
// disable its own user triggers inside this transaction.
const userTriggers = (
  await dst.query<{ t: string }>(`select distinct c.relname as t from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not g.tgisinternal`)
).rows.map((r) => r.t)
for (const t of userTriggers) await dst.query(`alter table public."${t}" disable trigger user`)
let total = 0
for (const t of order) {
  const colRows = (
    await dst.query<{ c: string; gen: boolean; type: string }>(
      `select a.attname as c, (a.attgenerated <> '') as gen, format_type(a.atttypid, a.atttypmod) as type
       from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`,
      [`public.${t}`],
    )
  ).rows.filter((c) => !c.gen)
  const cols = colRows.map((c) => c.c)
  const typeOf = new Map(colRows.map((c) => [c.c, c.type]))
  const srcCols = new Set((await src.query<{ c: string }>(`select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1`, [t])).rows.map((r) => r.c))
  const use = cols.filter((c) => srcCols.has(c))
  if (!use.length) continue
  const list = use.map((c) => `"${c}"`).join(', ')
  const sel = use.map((c) => (/^(json|jsonb)$/.test(typeOf.get(c) ?? '') || /^vector/.test(typeOf.get(c) ?? '') ? `"${c}"::text as "${c}"` : `"${c}"`)).join(', ')
  const rows = (await src.query(`select ${sel} from public."${t}"`)).rows
  for (let i = 0; i < rows.length; i += 200) {
    const batch = rows.slice(i, i + 200)
    const values: unknown[] = []
    const tuples = batch.map((row) => `(${use.map((c) => { values.push(row[c]); return `$${values.length}::${typeOf.get(c)}` }).join(', ')})`)
    await dst.query(`insert into public."${t}" (${list}) overriding system value values ${tuples.join(', ')}`, values)
  }
  total += rows.length
  console.log(`[move] ${t}: ${rows.length}`)
}
for (const t of userTriggers) await dst.query(`alter table public."${t}" enable trigger user`)
// Identity / serial sequences continue after the copied ids.
for (const s of (
  await dst.query<{ t: string; c: string; seq: string }>(
    `select c.relname as t, a.attname as c, pg_get_serial_sequence(format('public.%I', c.relname), a.attname) as seq
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and pg_get_serial_sequence(format('public.%I', c.relname), a.attname) is not null`,
  )
).rows)
  await dst.query(`select setval($1, greatest((select coalesce(max("${s.c}"), 0) from public."${s.t}"), 1))`, [s.seq])
await dst.query('commit')
console.log(`[move] copied ${total} rows into ${order.length} tables`)
await src.end()
await dst.end()
