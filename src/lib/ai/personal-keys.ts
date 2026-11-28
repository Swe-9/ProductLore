/**
 * Personal AI key: one Gemini key per person, used for the AI work that
 * person starts (asking a question, requesting a retro or brief draft, ending
 * a meeting, decision and signal suggestions), in every workspace they belong
 * to. It takes priority over the workspace key and the server key, so heavy
 * users are not limited by a shared free-tier quota.
 *
 * Stored encrypted (AES-256-GCM, ENCRYPTION_KEY) in user_ai_keys, a table
 * tenant roles cannot read. Decrypted only on the server to build a provider;
 * the browser only ever sees the model and the last 4 characters.
 */
import { type Queryable, maybeOne, withOwner } from '@/lib/db'
import { env } from '@/lib/env'
import { decryptSecret, encryptSecret } from '@/lib/security/crypto'
import { GeminiEmbedding, GeminiProvider } from './gemini'
import { FallbackProvider } from './llm'
import type { z } from 'zod'
import type { EmbeddingProvider, GenerateRequest, LLMProvider } from './types'
import { PROVIDER_INFO, verifyKey } from './workspace-keys'

export interface PersonalKeyInfo {
  provider: 'gemini'
  model: string
  hint: string
  verifiedAt: string | null
  lastUsedAt: string | null
  lastError: string | null
}

export const PERSONAL_DEFAULT_MODEL = PROVIDER_INFO.gemini.defaultModel

export async function getPersonalKeyInfo(userId: string): Promise<PersonalKeyInfo | null> {
  const r = await withOwner((c) =>
    maybeOne<{ model: string | null; key_hint: string; verified_at: string | null; last_used_at: string | null; last_error: string | null }>(
      c,
      `select model, key_hint, verified_at::text, last_used_at::text, last_error from user_ai_keys where user_id = $1`,
      [userId],
    ),
  )
  return r ? { provider: 'gemini', model: r.model ?? PERSONAL_DEFAULT_MODEL, hint: r.key_hint, verifiedAt: r.verified_at, lastUsedAt: r.last_used_at, lastError: r.last_error } : null
}

/** Verifies the key with one tiny call, then stores it encrypted. */
export async function savePersonalKey(userId: string, model: string, key: string) {
  await verifyKey('gemini', model, key)
  await withOwner((c) =>
    c.query(
      `insert into user_ai_keys (user_id, provider, model, key_ciphertext, key_hint, verified_at)
       values ($1, 'gemini', $2, $3, $4, now())
       on conflict (user_id) do update set model = excluded.model, key_ciphertext = excluded.key_ciphertext, key_hint = excluded.key_hint,
         verified_at = now(), last_error = null, updated_at = now()`,
      [userId, model, encryptSecret(key), `…${key.slice(-4)}`],
    ),
  )
  invalidate(userId)
}

export async function removePersonalKey(userId: string) {
  await withOwner((c) => c.query(`delete from user_ai_keys where user_id = $1`, [userId]))
  invalidate(userId)
}

const cache = new Map<string, { at: number; llm: LLMProvider | null; embedder: EmbeddingProvider | null }>()
const TTL_MS = 60_000
function invalidate(userId: string) {
  cache.delete(userId)
}

/** Same single-connection, owner-role read as workspace keys (see workspace-keys.ts). */
async function readRow(c: Queryable, userId: string) {
  const role = (await c.query<{ r: string }>(`select current_user as r`)).rows[0]!.r
  const tenant = role === 'productlore_app' || role === 'productlore_worker'
  if (tenant) await c.query('reset role')
  try {
    return await maybeOne<{ model: string | null; key_ciphertext: string }>(c, `select model, key_ciphertext from user_ai_keys where user_id = $1`, [userId])
  } finally {
    if (tenant) await c.query(`set local role ${role}`)
  }
}

/** Records the last use (and the last provider error) so the person can see their key works. */
class TrackedProvider implements LLMProvider {
  constructor(
    private inner: LLMProvider,
    private userId: string,
  ) {}
  get name() {
    return this.inner.name
  }
  get model() {
    return this.inner.model
  }
  async generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>): Promise<z.infer<S>> {
    try {
      const out = await this.inner.generate(req)
      void withOwner((c) => c.query(`update user_ai_keys set last_used_at = now(), last_error = null where user_id = $1`, [this.userId])).catch(() => undefined)
      return out
    } catch (err) {
      void withOwner((c) => c.query(`update user_ai_keys set last_error = $2 where user_id = $1`, [this.userId, (err as Error).message.slice(0, 300)])).catch(() => undefined)
      throw err
    }
  }
}

async function load(c: Queryable, userId: string) {
  const hit = cache.get(userId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit
  const row = await readRow(c, userId)
  let entry: { at: number; llm: LLMProvider | null; embedder: EmbeddingProvider | null } = { at: Date.now(), llm: null, embedder: null }
  if (row) {
    try {
      const key = decryptSecret(row.key_ciphertext)
      const model = row.model ?? PERSONAL_DEFAULT_MODEL
      // Falls back to the offline model if the personal key is rate-limited or down.
      entry = { at: Date.now(), llm: new FallbackProvider(new TrackedProvider(new GeminiProvider(model, key), userId)), embedder: new GeminiEmbedding(env().GEMINI_EMBEDDING_MODEL, key) }
    } catch (err) {
      console.error('[ai] could not decrypt personal key', (err as Error).message)
    }
  }
  cache.set(userId, entry)
  return entry
}

export async function personalLLM(c: Queryable, userId: string): Promise<LLMProvider | null> {
  return (await load(c, userId)).llm
}

/**
 * Personal embedder, only when it produces vectors comparable with the
 * workspace index (same Gemini embedding model as the server default).
 */
export async function personalEmbedder(c: Queryable, userId: string): Promise<EmbeddingProvider | null> {
  return (await load(c, userId)).embedder
}
