/**
 * Bring-your-own AI key, per workspace.
 *
 * Keys are encrypted at rest (AES-256-GCM via ENCRYPTION_KEY) in
 * workspace_ai_keys, a table tenant roles cannot read at all. They are only
 * decrypted server-side to build a provider, and never returned to the
 * browser: the UI only ever sees provider, model and the last 4 characters.
 */
import { type Queryable, maybeOne, withOwner } from '@/lib/db'
import { env } from '@/lib/env'
import { decryptSecret, encryptSecret } from '@/lib/security/crypto'
import { OpenAIEmbedding } from './embeddings'
import { GeminiEmbedding, GeminiProvider } from './gemini'
import { AnthropicProvider, FallbackProvider, OpenAIProvider } from './llm'
import { type EmbeddingProvider, type LLMProvider, ProviderError } from './types'

export type KeyProvider = 'gemini' | 'openai' | 'anthropic'

export const PROVIDER_INFO: Record<KeyProvider, { label: string; defaultModel: string; keyUrl: string; keyPattern: RegExp; embeds: boolean; note: string }> = {
  gemini: { label: 'Google Gemini', defaultModel: 'gemini-flash-lite-latest', keyUrl: 'https://aistudio.google.com/apikey', keyPattern: /^(AIza[\w-]{30,}|AQ\.[\w.-]{20,})$/, embeds: true, note: 'Free tier available. Also used for semantic search embeddings.' },
  openai: { label: 'OpenAI', defaultModel: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys', keyPattern: /^sk-[\w-]{20,}$/, embeds: true, note: 'Paid. Also used for semantic search embeddings.' },
  anthropic: { label: 'Anthropic Claude', defaultModel: 'claude-sonnet-4-5', keyUrl: 'https://console.anthropic.com/settings/keys', keyPattern: /^sk-ant-[\w-]{20,}$/, embeds: false, note: 'Paid. Anthropic has no embeddings API, so search keeps using the server default.' },
}

export interface WorkspaceKeyInfo {
  provider: KeyProvider
  model: string
  hint: string
  verifiedAt: string | null
  updatedAt: string
  addedBy: string | null
}

export async function getWorkspaceKeyInfo(workspaceId: string): Promise<WorkspaceKeyInfo | null> {
  const r = await withOwner((c) =>
    maybeOne<{ provider: KeyProvider; model: string | null; key_hint: string; verified_at: string | null; updated_at: string; added_by: string | null }>(
      c,
      `select k.provider, k.model, k.key_hint, k.verified_at::text, k.updated_at::text, u.name as added_by
       from workspace_ai_keys k left join users u on u.id = k.added_by where k.workspace_id = $1`,
      [workspaceId],
    ),
  )
  return r ? { provider: r.provider, model: r.model ?? PROVIDER_INFO[r.provider].defaultModel, hint: r.key_hint, verifiedAt: r.verified_at, updatedAt: r.updated_at, addedBy: r.added_by } : null
}

/** Builds a provider for an API key (used for both verification and use). */
function buildLLM(provider: KeyProvider, model: string, key: string): LLMProvider {
  const e = env()
  if (provider === 'gemini') return new GeminiProvider(model, key)
  if (provider === 'openai') return new OpenAIProvider(model, key, e.OPENAI_BASE_URL)
  return new AnthropicProvider(model, key, e.ANTHROPIC_BASE_URL)
}

function buildEmbedder(provider: KeyProvider, key: string): EmbeddingProvider | null {
  const e = env()
  if (provider === 'gemini') return new GeminiEmbedding(e.GEMINI_EMBEDDING_MODEL, key)
  if (provider === 'openai') return new OpenAIEmbedding('text-embedding-3-small', key, e.OPENAI_BASE_URL)
  return null
}

/** Small, cheap call that proves the key works and the model exists. */
export async function verifyKey(provider: KeyProvider, model: string, key: string): Promise<void> {
  const { z } = await import('zod')
  const llm = buildLLM(provider, model, key)
  try {
    await llm.generate({
      task: 'suggest_signals',
      system: 'You are a connectivity check. Reply with JSON only.',
      prompt: 'Return {"ok": true}.',
      schema: z.object({ ok: z.boolean() }),
      input: {},
      maxTokens: 30,
    })
  } catch (err) {
    const msg = (err as Error).message
    if (/401|403|API key not valid|invalid.api.key|PERMISSION_DENIED|authentication/i.test(msg)) throw new KeyError('The provider rejected this API key.')
    if (/404|not found|does not exist|model/i.test(msg) && !/quota/i.test(msg)) throw new KeyError(`The model "${model}" was not found for this key.`)
    if (/429|quota|rate/i.test(msg)) return // valid key, temporarily rate-limited: accept it
    throw new KeyError(`Could not verify the key: ${msg.slice(0, 160)}`)
  }
}

export async function saveWorkspaceKey(workspaceId: string, userId: string, provider: KeyProvider, model: string, key: string) {
  const hint = `…${key.slice(-4)}`
  await withOwner((c) =>
    c.query(
      `insert into workspace_ai_keys (workspace_id, provider, model, key_ciphertext, key_hint, added_by, verified_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (workspace_id) do update set provider = excluded.provider, model = excluded.model, key_ciphertext = excluded.key_ciphertext,
         key_hint = excluded.key_hint, added_by = excluded.added_by, verified_at = now(), updated_at = now()`,
      [workspaceId, provider, model, encryptSecret(key), hint, userId],
    ),
  )
  invalidate(workspaceId)
}

export async function removeWorkspaceKey(workspaceId: string) {
  await withOwner((c) => c.query(`delete from workspace_ai_keys where workspace_id = $1`, [workspaceId]))
  invalidate(workspaceId)
}

// Small per-process cache so every request does not decrypt the key again.
const cache = new Map<string, { at: number; llm: LLMProvider | null; embedder: EmbeddingProvider | null }>()
const TTL_MS = 60_000
function invalidate(workspaceId: string) {
  cache.delete(workspaceId)
}

/**
 * Reads the key on the caller's own connection, never a second one (a nested
 * transaction on another pooled connection can deadlock on single-process
 * Postgres such as PGlite). Inside a tenant/worker transaction the role is
 * switched back to the session (owner) role for this one fixed, parameterised
 * query only, then restored, so RLS stays in force for everything else.
 * This adds no new privilege: tenant code already runs as the session user's
 * connection and only server code (never user input) issues statements, so
 * the trust boundary is the server, not the database role. Tenant roles still
 * have no privileges on workspace_ai_keys.
 */
async function readKeyRow(c: Queryable, workspaceId: string) {
  const role = (await c.query<{ r: string }>(`select current_user as r`)).rows[0]!.r
  const tenant = role === 'productlore_app' || role === 'productlore_worker'
  if (tenant) await c.query('reset role')
  try {
    return await maybeOne<{ provider: KeyProvider; model: string | null; key_ciphertext: string }>(c, `select provider, model, key_ciphertext from workspace_ai_keys where workspace_id = $1`, [workspaceId])
  } finally {
    if (tenant) await c.query(`set local role ${role}`)
  }
}

async function load(c: Queryable, workspaceId: string) {
  const hit = cache.get(workspaceId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit
  const row = await readKeyRow(c, workspaceId)
  let entry: { at: number; llm: LLMProvider | null; embedder: EmbeddingProvider | null } = { at: Date.now(), llm: null, embedder: null }
  if (row) {
    try {
      const key = decryptSecret(row.key_ciphertext)
      const model = row.model ?? PROVIDER_INFO[row.provider].defaultModel
      entry = { at: Date.now(), llm: new FallbackProvider(buildLLM(row.provider, model, key)), embedder: buildEmbedder(row.provider, key) }
    } catch (err) {
      console.error('[ai] could not decrypt workspace key', (err as Error).message)
    }
  }
  cache.set(workspaceId, entry)
  return entry
}

/** The workspace's own model, or null to use the server default. */
export async function workspaceLLM(c: Queryable, workspaceId: string): Promise<LLMProvider | null> {
  return (await load(c, workspaceId)).llm
}

/** The workspace's own embedder, or null to use the server default. */
export async function workspaceEmbedder(c: Queryable, workspaceId: string): Promise<EmbeddingProvider | null> {
  return (await load(c, workspaceId)).embedder
}

export class KeyError extends ProviderError {
  constructor(message: string) {
    super(message, false)
  }
}
