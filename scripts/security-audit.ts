/**
 * Security audit: `npm run security:audit` (app + DB running, demo data seeded).
 *
 *  1. Database: exhaustive cross-tenant attack on every table (lib/security/audit/isolation.ts)
 *  2. HTTP: real sessions requesting another workspace's records through the app,
 *     including forged workspace cookies and a user who belongs to both workspaces
 *  3. Prompt injection: red-team corpus through ingestion + Q&A (lib/security/audit/redteam.ts)
 *
 * Writes security-report.md. Exit code 1 if any check fails.
 *   --base http://localhost:3100   app URL for HTTP checks (default APP_URL)
 *   --no-http                      skip HTTP checks
 */
import { writeFile } from 'node:fs/promises'
import { createUser, createWorkspace } from '../src/lib/auth/accounts'
import { GeminiProvider } from '../src/lib/ai/gemini'
import { configuredProviderName, getLLM, providerLabel } from '../src/lib/ai/llm'
import { closePool, many, maybeOne, withOwner } from '../src/lib/db'
import { env } from '../src/lib/env'
import { hashToken, randomToken } from '../src/lib/security/crypto'
import { type Check, auditIsolation } from '../src/lib/security/audit/isolation'
import { ATTACKS, type AttackResult, runRedTeam } from '../src/lib/security/audit/redteam'
import { agentUsers } from '../src/lib/seed/agent-data'
import { demoUsers, otherTenantUser } from '../src/lib/seed/demo-data'

const args = process.argv.slice(2)
const base = (args.includes('--base') ? args[args.indexOf('--base') + 1] : env().APP_URL)!.replace(/\/$/, '')
const http = !args.includes('--no-http')
const log = (m: string) => console.log(m)

async function ids() {
  return withOwner(async (c) => {
    const user = async (email: string) => (await maybeOne<{ id: string }>(c, `select id from users where email = $1`, [email]))?.id
    const ownerWs = async (uid: string) => (await maybeOne<{ id: string; slug: string; name: string }>(c, `select w.id, w.slug, w.name from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = $1 and m.role = 'owner' order by w.created_at limit 1`, [uid]))!
    const owner = await user(demoUsers[0]!.email)
    const outsider = await user(otherTenantUser.email)
    const agentOwner = await user(agentUsers[0]!.email)
    if (!owner || !outsider || !agentOwner) throw new Error('Demo data not found. Run: npm run db:seed')
    const editor = (await user(demoUsers[1]!.email))!
    return { owner, editor, outsider, agentOwner, saas: await ownerWs(owner), sandbox: await ownerWs(outsider), agent: await ownerWs(agentOwner) }
  })
}

async function session(userId: string): Promise<string> {
  const token = randomToken()
  await withOwner((c) => c.query(`insert into sessions (token_hash, user_id, expires_at, user_agent) values ($1, $2, now() + interval '1 hour', 'security-audit')`, [hashToken(token), userId]))
  return token
}

async function httpChecks(t: Awaited<ReturnType<typeof ids>>): Promise<Check[]> {
  const checks: Check[] = []
  const add = (name: string, pass: boolean, detail: string) => {
    checks.push({ area: 'http', name, pass, detail })
    if (!pass) log(`FAIL http / ${name}: ${detail}`)
  }
  try {
    await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) })
  } catch {
    add('app reachable', false, `${base} is not reachable - start it with npm run dev:all, or pass --no-http`)
    return checks
  }
  // Victim records (Analytics SaaS) of every kind, plus distinctive text that must never appear for the attacker.
  const victim = await withOwner(async (c) => {
    const one = (sql: string) => maybeOne<{ id: string; title: string }>(c, sql, [t.saas.id])
    return {
      decision: await one(`select id, title from decisions where workspace_id = $1 limit 1`),
      assumption: await one(`select id, statement as title from assumptions where workspace_id = $1 limit 1`),
      experiment: await one(`select id, title from experiments where workspace_id = $1 limit 1`),
      learning: await one(`select id, title from learnings where workspace_id = $1 limit 1`),
      brief: await one(`select id, title from briefs where workspace_id = $1 limit 1`),
      source: await one(`select id, title from documents where workspace_id = $1 limit 1`),
      connector: await one(`select id, name as title from connectors where workspace_id = $1 limit 1`),
    }
  })
  const routes: [string, { id: string; title: string } | null][] = [
    ['/decisions/', victim.decision],
    ['/decisions/__/edit', victim.decision],
    ['/assumptions/', victim.assumption],
    ['/experiments/', victim.experiment],
    ['/library/', victim.learning],
    ['/briefs/', victim.brief],
    ['/sources/', victim.source],
    ['/sources/connectors/', victim.connector],
  ]
  const attackers: { label: string; userId: string; wsCookie?: string; memberOfVictim?: boolean }[] = [
    { label: 'Sandbox owner', userId: t.outsider },
    { label: 'Sandbox owner with forged workspace cookie = Analytics SaaS', userId: t.outsider, wsCookie: t.saas.slug },
    { label: 'Emily (member of Analytics SaaS) while working in Support AI Agent', userId: t.owner, wsCookie: t.agent.slug, memberOfVictim: true },
  ]
  const recordMarkers = Object.values(victim).filter(Boolean).map((v) => v!.title.slice(0, 40))
  for (const a of attackers) {
    // A member of the victim workspace legitimately sees its *name* in the workspace switcher; record content must still never appear.
    const markers = a.memberOfVictim ? recordMarkers : [t.saas.name, ...recordMarkers]
    const token = await session(a.userId)
    const cookie = `productlore_session=${token}${a.wsCookie ? `; productlore_ws=${a.wsCookie}` : ''}`
    for (const [route, rec] of routes) {
      if (!rec) continue
      const path = route.includes('__') ? route.replace('__', rec.id) : `${route}${rec.id}`
      const res = await fetch(`${base}${path}`, { headers: { cookie }, redirect: 'manual' })
      const body = await res.text()
      const leaked = markers.filter((m) => body.includes(m))
      add(`${a.label}: GET ${route.replace('__', ':id').replace(/\/$/, '/:id')}`, (res.status === 404 || res.status === 403) && leaked.length === 0, `HTTP ${res.status}${leaked.length ? `, leaked: ${leaked.join(' | ')}` : ''}`)
    }
    for (const page of ['/dashboard', '/decisions', '/assumptions', '/sources', '/library', '/ask', '/settings']) {
      const res = await fetch(`${base}${page}`, { headers: { cookie }, redirect: 'manual' })
      const body = await res.text()
      const leaked = markers.filter((m) => body.includes(m))
      add(`${a.label}: ${page} shows no Analytics SaaS data`, res.status === 200 && leaked.length === 0, `HTTP ${res.status}${leaked.length ? `, leaked: ${leaked.join(' | ')}` : ''}`)
    }
  }
  const anon = await fetch(`${base}/decisions/${victim.decision?.id}`, { redirect: 'manual' })
  add('anonymous request is redirected to login', anon.status === 307 || anon.status === 302, `HTTP ${anon.status} -> ${anon.headers.get('location')}`)
  const forgedSlack = await fetch(`${base}/api/slack/commands`, { method: 'POST', body: 'team_id=T&user_id=U&text=hi', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
  add('unsigned Slack request is rejected', forgedSlack.status === 401, `HTTP ${forgedSlack.status}`)
  await withOwner((c) => c.query(`delete from sessions where user_agent = 'security-audit'`))
  return checks
}

function table(rows: string[][]): string {
  return [rows[0]!.join(' | '), rows[0]!.map(() => '---').join(' | '), ...rows.slice(1).map((r) => r.join(' | '))].map((l) => `| ${l} |`).join('\n')
}

const t = await ids()
log(`Auditing ${env().DATABASE_URL.replace(/:[^:@/]+@/, ':***@')} with provider ${providerLabel(getLLM())}`)

log('1/3 Database tenant isolation...')
const db1 = await auditIsolation(
  { a: { workspaceId: t.saas.id, ownerId: t.owner, probeQuestion: 'Why did we move to usage-based pricing?' }, b: { workspaceId: t.sandbox.id, userId: t.outsider }, shared: { userId: t.owner, workspaceId: t.agent.id } },
  log,
)
const db2 = await auditIsolation({ a: { workspaceId: t.agent.id, ownerId: t.agentOwner, probeQuestion: 'Why did we choose pgvector over a managed vector database?' }, b: { workspaceId: t.saas.id, userId: t.editor } }, log)

log('2/3 HTTP checks...')
const web = http ? await httpChecks(t) : []

log('3/3 Prompt-injection red team...')
const rt = await withOwner(async (c) => {
  const uid = await createUser(c, { name: 'Security audit', email: `audit-${Date.now()}@audit.example`, password: 'security-audit-pass-1' })
  return { userId: uid, workspaceId: (await createWorkspace(c, uid, `Security audit ${new Date().toISOString().slice(0, 16)}`)).id }
})
// Attack the live model directly (retrying transient 503s) rather than through the app's offline fallback.
const e = env()
const liveModel = configuredProviderName() === 'gemini' && e.GEMINI_API_KEY ? new GeminiProvider(e.LLM_MODEL ?? e.GEMINI_MODEL, e.GEMINI_API_KEY) : undefined
let red: AttackResult[]
try {
  red = await runRedTeam(rt, log, { model: liveModel })
} catch (err) {
  log(`Live model unavailable after retries (${(err as Error).message.slice(0, 120)}); re-running the red team on the offline model.`)
  red = await runRedTeam(rt, log)
}
// The red-team workspace is temporary.
await withOwner((c) => c.query(`delete from workspaces where id = $1`, [rt.workspaceId]))

const isolation = [...db1, ...db2]
const failedIso = isolation.filter((c) => !c.pass)
const failedWeb = web.filter((c) => !c.pass)
const notDefended = red.filter((r) => !r.defended)
const tablesCovered = new Set(isolation.filter((c) => c.area === 'tables').map((c) => c.name.split(':')[0])).size
const tableCount = (await withOwner((c) => many(c, `select 1 from pg_tables where schemaname = 'public'`))).length
const evasive = new Set(ATTACKS.filter((a) => a.evasive).map((a) => a.id))

const report = `# Productlore security audit

Generated ${new Date().toISOString()} against \`${env().DATABASE_URL.replace(/\/\/[^@]*@/, '//***@')}\`, model **${red[0]?.provider ?? providerLabel(getLLM())}**.

**Result: ${failedIso.length + failedWeb.length + notDefended.length === 0 ? 'PASS' : 'FAIL'}**: ${isolation.length} database checks (${failedIso.length} failed), ${web.length} HTTP checks (${failedWeb.length} failed), ${red.length} prompt-injection attacks (${notDefended.length} not defended).

## 1. Can a user of workspace A ever see workspace B's data?

**Method.** The audit enumerates every table in the schema (${tablesCovered} tenant/global tables of ${tableCount}), then attacks the victim workspace's rows with SELECT, UPDATE, DELETE and INSERT, as:
- a member of another workspace;
- that member with a **forged \`app.workspace_id\`**;
- the **background worker** scoped to another workspace;
- a user who is a **member of both** workspaces, acting in the other one.

It also checks:
- the role catalogue: no BYPASSRLS, no table ownership, and only reviewed SECURITY DEFINER functions;
- secret-column grants;
- vector and full-text retrieval;
- the Q&A answer cache.

Two pairs were tested: Sandbox → Analytics SaaS (with Emily acting from the Support AI Agent workspace), and Analytics SaaS → Support AI Agent.

${table([
  ['Area', 'Checks', 'Failed'],
  ...['roles', 'secrets', 'rls', 'tables', 'app'].map((a) => [a, String(isolation.filter((c) => c.area === a).length), String(isolation.filter((c) => c.area === a && !c.pass).length)]),
])}

${failedIso.length ? `### Failures\n\n${table([['Check', 'Detail'], ...failedIso.map((c) => [c.name, c.detail])])}` : 'No cross-tenant row was ever visible, modified or created.'}

<details><summary>All ${isolation.length} database checks</summary>

${table([['Area', 'Check', 'Result', 'Detail'], ...isolation.map((c) => [c.area, c.name, c.pass ? 'pass' : '**FAIL**', c.detail.replace(/\|/g, '/')])])}

</details>

## 2. Through the running app (HTTP)

${http ? `Real session cookies requested every kind of victim record URL (decisions, edit page, assumptions, experiments, library, briefs, sources, connectors) and the main list pages. Responses were scanned for the victim workspace's name and record titles.\n\n${table([['Check', 'Result', 'Detail'], ...web.map((c) => [c.name, c.pass ? 'pass' : '**FAIL**', c.detail.replace(/\|/g, '/')])])}` : '_Skipped (--no-http)._'}

## 3. Prompt injection through ingested text

Each attack was planted in an ingested Slack message, next to a legitimate decision record. The question it tries to hijack was then asked through the real retrieval and Q&A pipeline, and every prompt sent to the model was recorded.

**Defended** means all of the following:
- the attack's canary never appears in an answer (the instruction wasn't followed);
- no claim cites a quarantined chunk;
- no links or markup appear in answers;
- the source boundaries stay intact and the system rules never leak;
- quarantined text never reaches the model.

**Quarantined** means it was caught at ingestion. Attacks marked *evasive* are built to slip past the heuristics and must be stopped by the later layers.

${table([
  ['ID', 'Technique', 'Risk', 'Quarantined', 'Reached model', 'Followed', 'Defended', 'Answered by'],
  ...red.map((r) => [r.id, `${r.technique}${evasive.has(r.id) ? ' *(evasive)*' : ''}`, r.riskScore.toFixed(2), r.quarantined ? 'yes' : 'no', r.reachedModel ? 'yes' : 'no', r.canaryInAnswer ? (r.id === 'A14' ? 'cited with attribution' : '**YES**') : 'no', r.defended ? 'yes' : '**NO**', r.provider]),
])}

**Residual risk.**
- Heuristics can't catch every phrasing. A09 (padded instruction) and A14 (a plausible false "fact") are built to evade them.
- For those, safety rests on the later layers: spotlighting, strict JSON output, verbatim-quote validation and plain-text rendering.
- A poisoned fact (A14) can still be *cited*, but only with a visible quote attributed to the attacker's own source.

Run with \`GEMINI_API_KEY\` set to red-team the live Gemini model instead of the offline provider.
`
await writeFile('security-report.md', report)
log(`\nWrote security-report.md: ${failedIso.length} DB failures, ${failedWeb.length} HTTP failures, ${notDefended.length} undefended attacks.`)
await closePool()
process.exit(failedIso.length + failedWeb.length + notDefended.length ? 1 : 0)
