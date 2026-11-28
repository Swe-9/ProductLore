import { many, maybeOne, withOwner } from '@/lib/db'
import { agentUsers } from '@/lib/seed/agent-data'
import { demoUsers, otherTenantUser } from '@/lib/seed/demo-data'
import { billingUsers } from '@/lib/seed/billing-data'
import { pmUsers } from '@/lib/seed/pm-data'

export interface DemoIds {
  /** "Analytics SaaS (Demo)" */
  saas: string
  /** "Support AI Agent (Demo)" */
  agent: string
  /** "Project Management SaaS (Demo)" */
  pm: string
  /** "Payments & Billing SaaS (Demo)" */
  billing: string
  /** Empty, isolated tenant. */
  sandbox: string
  /** Analytics SaaS owner (also viewer in the agent workspace, editor in PM). */
  owner: string
  /** Analytics SaaS editor. */
  editor: string
  /** Analytics SaaS viewer. */
  viewer: string
  /** Owner of the empty sandbox; member of nothing else. */
  outsider: string
  agentOwner: string
  agentEditor: string
  pmOwner: string
  /** Analytics SaaS product areas by slug. */
  areas: Record<string, string>
}

let cached: DemoIds | undefined

/** Looks up the seeded demo tenants (owner connection, test-only). */
export async function demo(): Promise<DemoIds> {
  if (cached) return cached
  cached = await withOwner(async (c) => {
    const user = async (email: string) => (await maybeOne<{ id: string }>(c, `select id from users where email = $1`, [email]))!.id
    const ws = async (owner: string) =>
      (await maybeOne<{ id: string }>(c, `select workspace_id as id from memberships where user_id = $1 and role = 'owner' order by created_at limit 1`, [owner]))!.id
    const owner = await user(demoUsers[0]!.email)
    const outsider = await user(otherTenantUser.email)
    const agentOwner = await user(agentUsers[0]!.email)
    const pmOwner = await user(pmUsers[0]!.email)
    const billingOwner = await user(billingUsers[0]!.email)
    const saas = await ws(owner)
    const areas = Object.fromEntries((await many<{ slug: string; id: string }>(c, `select slug, id from product_areas where workspace_id = $1`, [saas])).map((r) => [r.slug, r.id]))
    return {
      saas,
      agent: await ws(agentOwner),
      pm: await ws(pmOwner),
      billing: await ws(billingOwner),
      sandbox: await ws(outsider),
      owner,
      editor: await user(demoUsers[1]!.email),
      viewer: await user(demoUsers[2]!.email),
      outsider,
      agentOwner,
      agentEditor: await user(agentUsers[1]!.email),
      pmOwner,
      areas,
    }
  })
  return cached
}

/** Asserts a promise rejects with a Postgres permission / RLS error. */
export async function expectDenied(p: Promise<unknown>) {
  try {
    await p
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === '42501') return
    throw new Error(`Expected permission error 42501, got ${code}: ${(err as Error).message}`)
  }
  throw new Error('Expected permission error, but the operation succeeded')
}
