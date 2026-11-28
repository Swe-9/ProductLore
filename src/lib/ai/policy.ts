/**
 * Per-workspace AI policy.
 *  1. External AI off (admin setting): always the offline providers; nothing
 *     leaves the server.
 *  2. The personal Gemini key of the person who started the work.
 *  3. Workspace's own API key (bring your own key): that provider is used.
 *  4. Otherwise the server default from the environment (GEMINI_API_KEY, ...).
 * Tests that inject a provider (setLLMForTests) always win, so the suite stays
 * deterministic.
 */
import type { Queryable } from '@/lib/db'
import { maybeOne } from '@/lib/db'
import { getEmbedder, getLocalEmbedder, hasTestEmbedder } from './embeddings'
import { getLLM, getLocalLLM, hasTestLLM } from './llm'
import type { EmbeddingProvider, LLMProvider } from './types'
import { personalEmbedder, personalLLM } from './personal-keys'
import { workspaceEmbedder, workspaceLLM } from './workspace-keys'

export async function externalAiAllowed(c: Queryable, workspaceId: string): Promise<boolean> {
  const r = await maybeOne<{ v: string | null }>(c, `select settings->>'externalAi' as v from workspaces where id = $1`, [workspaceId])
  return r?.v !== 'false'
}

/**
 * The model for AI work. `userId` is the person who started it (asking a
 * question, requesting a draft, ending a meeting); their personal key, if they
 * saved one, is used first so they are not limited by a shared quota.
 */
export async function llmFor(c: Queryable, workspaceId: string, userId?: string | null): Promise<LLMProvider> {
  if (!(await externalAiAllowed(c, workspaceId))) return getLocalLLM()
  if (hasTestLLM()) return getLLM()
  if (userId) {
    const mine = await personalLLM(c, userId)
    if (mine) return mine
  }
  return (await workspaceLLM(c, workspaceId)) ?? getLLM()
}

export async function embedderFor(c: Queryable, workspaceId: string, userId?: string | null): Promise<EmbeddingProvider> {
  if (!(await externalAiAllowed(c, workspaceId))) return getLocalEmbedder()
  if (hasTestEmbedder()) return getEmbedder()
  const shared = (await workspaceEmbedder(c, workspaceId)) ?? getEmbedder()
  if (userId) {
    // Vectors are only comparable within one model, so the personal key is used
    // for search only when it embeds with the same model as the workspace index.
    const mine = await personalEmbedder(c, userId)
    if (mine && mine.model === shared.model) return mine
  }
  return shared
}
