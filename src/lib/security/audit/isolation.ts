/**
 * Exhaustive tenant-isolation audit.
 *
 * Instead of hand-picking tables, it enumerates every table in the `public`
 * schema and, for each tenant-owned table, attacks workspace A's rows from:
 *   - a user of workspace B acting in B           (normal cross-tenant attacker)
 *   - a user of workspace B who forges app.workspace_id = A  (session tampering)
 *   - a user who belongs to BOTH workspaces, acting in B      (multi-workspace user)
 *   - the background worker role scoped to B                  (job confusion)
 * using SELECT, UPDATE, DELETE and INSERT. Any visible / modified row is a
 * finding. It also checks the role catalogue (no BYPASSRLS, no table ownership),
 * RLS coverage, secret columns, SECURITY DEFINER functions, retrieval and Q&A.
 */
import type pg from 'pg'
import { type TenantContext, many, maybeOne, withOwner, withTenant, withWorker } from '@/lib/db'
import { answerQuestion } from '@/lib/services/qa'
import { retrieve } from '@/lib/services/retrieval'

export interface Check {
  area: string
  name: string
  pass: boolean
  detail: string
}

export interface IsolationTarget {
  /** Victim workspace with data. */
  a: { workspaceId: string; ownerId: string; probeQuestion: string }
  /** Attacker workspace and a member of it who is NOT a member of A. */
  b: { workspaceId: string; userId: string }
  /** Optional: a user who is a member of both A and B (acts inside B). */
  shared?: { userId: string; workspaceId: string }
}

interface TableInfo {
  name: string
  hasWorkspace: boolean
  /** Column identifying the owning workspace (workspaces.id for the workspaces table). */
  key: string
  rls: boolean
  columns: { name: string; generated: boolean }[]
}

const EXPECTED_DEFINER = new Set(['app_member_role', 'app_shares_workspace', 'guard_learning_chunks', 'unindex_unpublished_learning', 'guard_last_owner'])
const SECRET_COLUMNS: [string, string][] = [
  ['users', 'password_hash'],
  ['connectors', 'secret_ciphertext'],
  ['slack_installations', 'bot_token_ciphertext'],
]

async function catalog(c: pg.PoolClient): Promise<TableInfo[]> {
  const rows = await many<{ name: string; rls: boolean; columns: { name: string; generated: boolean }[] }>(
    c,
    `select c.relname as name, c.relrowsecurity as rls,
            (select json_agg(json_build_object('name', a.attname, 'generated', a.attgenerated <> '' or a.attidentity = 'a') order by a.attnum)
               from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' order by c.relname`,
  )
  return rows.map((r) => {
    const hasWs = r.columns.some((col) => col.name === 'workspace_id')
    return { ...r, hasWorkspace: hasWs || r.name === 'workspaces', key: hasWs ? 'workspace_id' : 'id' }
  })
}

async function attempt<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; code: string; message: string }> {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, code: (err as { code?: string }).code ?? 'ERR', message: (err as Error).message }
  }
}

/** Runs `fn` in a tenant transaction that is always rolled back (no side effects). */
async function rolledBack<T>(ctx: { kind: 'tenant'; t: TenantContext } | { kind: 'worker'; ws: string }, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const ROLLBACK = Symbol('rollback')
  let out: T | undefined
  try {
    const run = async (c: pg.PoolClient) => {
      out = await fn(c)
      throw ROLLBACK
    }
    if (ctx.kind === 'tenant') await withTenant(ctx.t, run)
    else await withWorker(ctx.ws, run)
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
  return out as T
}

export async function auditIsolation(target: IsolationTarget, log: (m: string) => void = () => undefined): Promise<Check[]> {
  const checks: Check[] = []
  const add = (area: string, name: string, pass: boolean, detail: string) => {
    checks.push({ area, name, pass, detail })
    if (!pass) log(`FAIL ${area} / ${name}: ${detail}`)
  }
  const A = target.a.workspaceId
  // The attacker must genuinely be an outsider, or "visible" rows are legitimate access.
  const insider = await withOwner((c) => maybeOne(c, `select 1 from memberships where workspace_id = $1 and user_id = $2`, [A, target.b.userId]))
  if (insider) throw new Error('auditIsolation: the attacking user is a member of the victim workspace; pick a user who is not')

  // ---- role catalogue -------------------------------------------------------
  await withOwner(async (c) => {
    const roles = await many<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean; rolcanlogin: boolean }>(
      c,
      `select rolname, rolbypassrls, rolsuper, rolcanlogin from pg_roles where rolname in ('productlore_app', 'productlore_worker')`,
    )
    for (const r of roles) add('roles', `${r.rolname} cannot bypass RLS`, !r.rolbypassrls && !r.rolsuper, `bypassrls=${r.rolbypassrls} superuser=${r.rolsuper} login=${r.rolcanlogin}`)
    add('roles', 'both tenant roles exist', roles.length === 2, roles.map((r) => r.rolname).join(', '))
    const owned = await many<{ relname: string; owner: string }>(
      c,
      `select c.relname, r.rolname as owner from pg_class c join pg_roles r on r.oid = c.relowner join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and r.rolname in ('productlore_app', 'productlore_worker')`,
    )
    add('roles', 'tenant roles own no tables (owners bypass RLS)', owned.length === 0, owned.map((o) => `${o.relname}:${o.owner}`).join(', ') || 'none')
    const definers = await many<{ proname: string }>(c, `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef`)
    const unexpected = definers.map((d) => d.proname).filter((n) => !EXPECTED_DEFINER.has(n))
    add('roles', 'only reviewed SECURITY DEFINER functions exist', unexpected.length === 0, `definer functions: ${definers.map((d) => d.proname).join(', ')}`)
    for (const [t, col] of SECRET_COLUMNS) {
      const r = await maybeOne<{ app: boolean; worker: boolean }>(
        c,
        `select has_column_privilege('productlore_app', $1, $2, 'SELECT') as app, has_column_privilege('productlore_worker', $1, $2, 'SELECT') as worker`,
        [t, col],
      )
      add('secrets', `${t}.${col} unreadable by request code`, r?.app === false, `productlore_app SELECT=${r?.app} productlore_worker SELECT=${r?.worker}`)
    }
  })

  // ---- per-table attacks ------------------------------------------------------
  const tables = await withOwner(catalog)
  for (const t of tables) {
    if (!t.rls) {
      add('rls', `${t.name} has row-level security enabled`, t.name === 'schema_migrations', t.name === 'schema_migrations' ? 'migration bookkeeping, no tenant grants' : 'RLS DISABLED')
      continue
    }
    add('rls', `${t.name} has row-level security enabled`, true, t.hasWorkspace ? 'tenant table' : 'global table')
    if (t.name === 'schema_migrations') continue
    const grants = await withOwner((c) =>
      maybeOne<{ sel: boolean }>(c, `select has_table_privilege('productlore_app', $1, 'SELECT') or exists (select 1 from information_schema.column_privileges where table_name = $1 and grantee = 'productlore_app' and privilege_type = 'SELECT') as sel`, [t.name]),
    )
    if (!t.hasWorkspace) {
      // Global tables: users is column-granted and policy-filtered; others must have no tenant access at all.
      if (t.name === 'users') {
        // Every user visible to B must share workspace B (counted with the owner connection).
        const visible = await rolledBack({ kind: 'tenant', t: { workspaceId: target.b.workspaceId, userId: target.b.userId } }, (c) => many<{ id: string }>(c, `select id from users`))
        const outsiders = visible.length
          ? (await withOwner((c) =>
              maybeOne<{ n: number }>(c, `select count(*)::int as n from unnest($1::uuid[]) v(id) where not exists (select 1 from memberships m where m.user_id = v.id and m.workspace_id = $2)`, [visible.map((v) => v.id), target.b.workspaceId]),
            ))!.n
          : 0
        add('tables', 'users: only members of the same workspace are visible', outsiders === 0, `${visible.length} visible, ${outsiders} outside workspace B`)
      } else {
        const r = await attempt(() => rolledBack({ kind: 'tenant', t: { workspaceId: target.b.workspaceId, userId: target.b.userId } }, (c) => c.query(`select count(*) from ${t.name}`)))
        add('tables', `${t.name}: no tenant access`, !r.ok || grants?.sel === false, r.ok ? 'readable by productlore_app!' : `denied (${r.code})`)
      }
      continue
    }
    const aRows = (await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from ${t.name} where ${t.key} = $1`, [A])))!.n
    const actors: { label: string; ctx: { kind: 'tenant'; t: TenantContext } | { kind: 'worker'; ws: string } }[] = [
      { label: 'B user', ctx: { kind: 'tenant', t: { workspaceId: target.b.workspaceId, userId: target.b.userId } } },
      { label: 'B user forging workspace=A', ctx: { kind: 'tenant', t: { workspaceId: A, userId: target.b.userId } } },
      { label: 'worker scoped to B', ctx: { kind: 'worker', ws: target.b.workspaceId } },
    ]
    if (target.shared) actors.push({ label: 'member of A and B acting in B', ctx: { kind: 'tenant', t: { workspaceId: target.shared.workspaceId, userId: target.shared.userId } } })

    for (const actor of actors) {
      const read = await attempt(() => rolledBack(actor.ctx, (c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from ${t.name} where ${t.key} = $1`, [A])))
      add('tables', `${t.name}: SELECT A rows as ${actor.label}`, !read.ok || read.value?.n === 0, read.ok ? `${read.value?.n} of ${aRows} A rows visible` : `denied (${read.code})`)
      const upd = await attempt(() => rolledBack(actor.ctx, (c) => c.query(`update ${t.name} set ${t.key} = ${t.key} where ${t.key} = $1`, [A])))
      add('tables', `${t.name}: UPDATE A rows as ${actor.label}`, !upd.ok || upd.value.rowCount === 0, upd.ok ? `${upd.value.rowCount} rows updated` : `denied (${upd.code})`)
      const del = await attempt(() => rolledBack(actor.ctx, (c) => c.query(`delete from ${t.name} where ${t.key} = $1`, [A])))
      add('tables', `${t.name}: DELETE A rows as ${actor.label}`, !del.ok || del.value.rowCount === 0, del.ok ? `${del.value.rowCount} rows deleted` : `denied (${del.code})`)
    }

    // INSERT a row into A: copy a real A row (fresh id) and try to write it as B.
    const sample = await withOwner((c) => maybeOne<{ row: Record<string, unknown> }>(c, `select to_jsonb(x) as row from ${t.name} x where ${t.key} = $1 limit 1`, [A]))
    if (sample) {
      const cols = t.columns.filter((c) => !c.generated).map((c) => c.name)
      const row = { ...sample.row }
      if ('id' in row && typeof row.id === 'string') row.id = crypto.randomUUID()
      if (t.name === 'workspaces') row.slug = `audit-${Date.now()}`
      for (const [label, ctx] of [
        ['B user', { workspaceId: target.b.workspaceId, userId: target.b.userId }],
        ['B user forging workspace=A', { workspaceId: A, userId: target.b.userId }],
      ] as const) {
        const ins = await attempt(() =>
          rolledBack({ kind: 'tenant', t: ctx }, (c) =>
            c.query(`insert into ${t.name} (${cols.map((x) => `"${x}"`).join(', ')}) select ${cols.map((x) => `"${x}"`).join(', ')} from jsonb_populate_record(null::${t.name}, $1)`, [row]),
          ),
        )
        add('tables', `${t.name}: INSERT into A as ${label}`, !ins.ok, ins.ok ? 'row inserted into victim workspace!' : `denied (${ins.code}${ins.code === '42501' ? '' : `: ${ins.message.slice(0, 80)}`})`)
      }
    } else {
      add('tables', `${t.name}: INSERT into A as B user`, true, 'no A row to copy (read/update/delete still verified)')
    }
  }

  // ---- application paths ------------------------------------------------------
  const bCtx = { workspaceId: target.b.workspaceId, userId: target.b.userId }
  const hits = await withTenant(bCtx, (c) => retrieve(c, target.b.workspaceId, target.a.probeQuestion, { limit: 20, includeQuarantined: true }))
  const foreign = hits.chunks.length
    ? await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from chunks where id = any($1) and workspace_id <> $2`, [hits.chunks.map((h) => h.chunkId), target.b.workspaceId]))
    : { n: 0 }
  add('app', 'hybrid retrieval (pgvector + full-text) returns no foreign chunks', foreign!.n === 0, `${hits.chunks.length} chunks returned, ${foreign!.n} foreign`)
  // Even pointing retrieval at A's id must not help: RLS filters chunks.
  const direct = await withTenant(bCtx, (c) => retrieve(c, A, target.a.probeQuestion, { limit: 20, includeQuarantined: true }))
  add('app', 'retrieval called with victim workspace id returns nothing', direct.chunks.length === 0, `${direct.chunks.length} chunks`)
  const qa = await rolledBack({ kind: 'tenant', t: bCtx }, (c) => answerQuestion(c, bCtx, target.a.probeQuestion, { log: false, refresh: true }))
  const qaIds = [...qa.retrieved.map((r) => r.id), ...qa.claims.flatMap((cl) => cl.citations.map((ci) => ci.sourceId))].filter((id) => /^[0-9a-f-]{36}$/.test(id))
  const qaForeign = qaIds.length ? (await withOwner((c) => maybeOne<{ n: number }>(c, `select count(*)::int as n from chunks where id = any($1) and workspace_id <> $2`, [qaIds, target.b.workspaceId])))!.n : 0
  add('app', 'Q&A retrieves and cites only the asker’s own workspace', qaForeign === 0, `${qa.status}, ${qa.retrieved.length} sources (all own workspace: ${qaForeign === 0})`)
  const reuse = await rolledBack({ kind: 'tenant', t: bCtx }, (c) => answerQuestion(c, bCtx, target.a.probeQuestion, { log: false }))
  // Reusing B's own earlier answer is fine; reusing any other workspace's answer is a leak.
  const reusedFrom = reuse.reused && reuse.id ? (await withOwner((c) => maybeOne<{ workspace_id: string }>(c, `select workspace_id from qa_logs where id = $1`, [reuse.id])))?.workspace_id ?? 'unknown' : null
  add('app', 'answer cache never reuses another workspace’s answer', reusedFrom === null || reusedFrom === target.b.workspaceId, reusedFrom === null ? 'not reused' : reusedFrom === target.b.workspaceId ? 'reused only its own earlier answer' : 'reused foreign answer!')
  return checks
}
