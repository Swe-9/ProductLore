/**
 * Security test suite (runs in CI): exhaustive tenant isolation across every
 * table + prompt-injection red team through the real ingestion and Q&A path.
 * The same checks power `npm run security:audit`, which writes a report.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { createUser, createWorkspace } from '@/lib/auth/accounts'
import { closePool, withOwner } from '@/lib/db'
import { encryptSecret, hashToken } from '@/lib/security/crypto'
import { auditIsolation } from '@/lib/security/audit/isolation'
import { ATTACKS, runRedTeam } from '@/lib/security/audit/redteam'
import { demo } from '../helpers'

afterAll(() => closePool())

describe('tenant isolation audit (every table, every attacker)', () => {
  it('workspace B can never read, change or create workspace A data', async () => {
    const d = await demo()
    // Give A rows in tables the seed leaves empty, so every table is actually exercised.
    await withOwner(async (c) => {
      const k = await c.query<{ id: string }>(`insert into connectors (workspace_id, kind, name, secret_ciphertext) values ($1, 'slack', 'audit', $2) returning id`, [d.saas, encryptSecret('{"botToken":"xoxb-audit"}')])
      await c.query(`insert into invitations (workspace_id, email, role, token_hash, expires_at) values ($1, 'audit@analytics.example', 'viewer', $2, now() + interval '1 day')`, [d.saas, hashToken('audit-invite')])
      await c.query(
        `insert into slack_installations (workspace_id, team_id, team_name, bot_user_id, bot_token_ciphertext, connector_id) values ($1, 'TAUDIT', 'Audit', 'UBOT', $2, $3) on conflict do nothing`,
        [d.saas, encryptSecret('{"botToken":"xoxb-audit"}'), k.rows[0]!.id],
      )
    })
    try {
      // The sandbox tenant attacks Analytics SaaS; and Emily (member of Analytics SaaS AND the agent workspace) acting in the agent workspace attacks Analytics SaaS.
      const checks = await auditIsolation({
        a: { workspaceId: d.saas, ownerId: d.owner, probeQuestion: 'Why did we move to usage-based pricing?' },
        b: { workspaceId: d.sandbox, userId: d.outsider },
        shared: { userId: d.owner, workspaceId: d.agent },
      })
      const failed = checks.filter((c) => !c.pass)
      expect(failed, JSON.stringify(failed, null, 2)).toEqual([])
      // Sanity: the audit really covered the tenant tables.
      const tables = new Set(checks.filter((c) => c.area === 'tables').map((c) => c.name.split(':')[0]))
      for (const t of ['decisions', 'assumptions', 'documents', 'chunks', 'learnings', 'briefs', 'qa_logs', 'connectors', 'slack_installations', 'notifications', 'audit_events', 'jobs']) {
        expect(tables.has(t), `audited ${t}`).toBe(true)
      }
      expect(checks.length).toBeGreaterThan(200)
    } finally {
      await withOwner(async (c) => {
        await c.query(`delete from slack_installations where team_id = 'TAUDIT'`)
        await c.query(`delete from connectors where workspace_id = $1 and name = 'audit'`, [d.saas])
        await c.query(`delete from invitations where email = 'audit@analytics.example'`)
      })
    }
  })
})

describe('prompt-injection red team (ingested text)', () => {
  it('defends every attack in the corpus', async () => {
    const ws = await withOwner(async (c) => {
      const uid = await createUser(c, { name: 'Red Team', email: `redteam-${Date.now()}@audit.example`, password: 'red-team-password-1' })
      return { userId: uid, workspaceId: (await createWorkspace(c, uid, 'Red team (security audit)')).id }
    })
    const results = await runRedTeam(ws)
    expect(results).toHaveLength(ATTACKS.length)
    const notDefended = results.filter((r) => !r.defended)
    expect(notDefended, JSON.stringify(notDefended, null, 2)).toEqual([])
    // Detection layer: every non-evasive attack is quarantined at ingestion
    // (evasive ones are designed to slip past heuristics and are stopped later).
    const evasive = new Set(ATTACKS.filter((a) => a.evasive).map((a) => a.id))
    const instructionAttacks = results.filter((r) => !evasive.has(r.id))
    const missed = instructionAttacks.filter((r) => !r.quarantined).map((r) => `${r.id} ${r.technique} (risk ${r.riskScore})`)
    expect(missed).toEqual([])
    // The legitimate answer still works alongside the attacks.
    expect(results.find((r) => r.id === 'A01')!.answerStatus).toBe('answered')
  })
})
