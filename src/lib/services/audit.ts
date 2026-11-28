import type { Queryable } from '@/lib/db'

/**
 * Append an audit event. When `actorId` is null the acting user of the current
 * tenant transaction is used (null inside worker transactions = system).
 */
export async function audit(
  c: Queryable,
  e: { workspaceId: string; actorId: string | null; action: string; entity: string; entityId?: string | null; data?: Record<string, unknown> },
) {
  await c.query(
    `insert into audit_events (workspace_id, actor_id, action, entity, entity_id, data)
     values ($1, coalesce($2::uuid, nullif(current_setting('app.user_id', true), '')::uuid), $3, $4, $5, $6)`,
    [e.workspaceId, e.actorId, e.action, e.entity, e.entityId ?? null, e.data ?? {}],
  )
}
