/**
 * AI assists for fast capture. Output is always a *suggestion* shown to a
 * human (form / Slack modal) before anything is saved.
 */
import { providerLabel } from '@/lib/ai/llm'
import { localStructureDecision } from '@/lib/ai/local'
import { llmFor } from '@/lib/ai/policy'
import { structureDecisionPrompt, suggestSignalsPrompt } from '@/lib/ai/prompts'
import { type StructuredDecision, signalSuggestionSchema, structuredDecisionSchema } from '@/lib/ai/schemas'
import type { GenerateMeta } from '@/lib/ai/types'
import { cleanModelText } from '@/lib/citations/validate'
import type { Queryable } from '@/lib/db'
import { sanitizeUntrusted } from '@/lib/security/injection'

export const MAX_NOTE_CHARS = 6000

function tidy(d: StructuredDecision): StructuredDecision {
  const t = (s: string, n: number) => cleanModelText(s).slice(0, n)
  return {
    title: t(d.title, 200),
    context: t(d.context, 4000),
    options: d.options.map((o) => ({ title: t(o.title, 200), pros: t(o.pros, 500), cons: t(o.cons, 500) })).filter((o) => o.title),
    choice: t(d.choice, 1000),
    rationale: t(d.rationale, 4000),
    assumptions: d.assumptions.map((a) => t(a, 300)).filter((a) => a.length >= 5),
  }
}

export async function structureDecision(
  c: Queryable,
  workspaceId: string,
  rawText: string,
  opts: { offlineOnly?: boolean; userId?: string | null } = {},
): Promise<{ draft: StructuredDecision; provider: string }> {
  const text = sanitizeUntrusted(rawText).slice(0, MAX_NOTE_CHARS)
  if (opts.offlineOnly) return { draft: tidy(localStructureDecision(text)), provider: 'local:productlore-extractive-v1' }
  const llm = await llmFor(c, workspaceId, opts.userId)
  const meta: GenerateMeta = {}
  const { system, prompt } = structureDecisionPrompt(text)
  const draft = await llm.generate({ task: 'structure_decision', system, prompt, schema: structuredDecisionSchema, input: { text }, meta })
  const out = tidy(draft)
  // Never return an empty title: fall back to the offline parse for it.
  if (!out.title) out.title = tidy(localStructureDecision(text)).title || text.slice(0, 80)
  return { draft: out, provider: meta.provider ?? providerLabel(llm) }
}

export async function suggestSignals(c: Queryable, workspaceId: string, statement: string, context = '', userId?: string | null): Promise<{ signals: string[]; provider: string }> {
  const llm = await llmFor(c, workspaceId, userId)
  const meta: GenerateMeta = {}
  const s = sanitizeUntrusted(statement).slice(0, 500)
  const { system, prompt } = suggestSignalsPrompt(s, sanitizeUntrusted(context).slice(0, 1000))
  const out = await llm.generate({ task: 'suggest_signals', system, prompt, schema: signalSuggestionSchema, input: { statement: s }, meta })
  return { signals: out.signals.map(cleanModelText).filter((x) => x.length >= 3).slice(0, 4), provider: meta.provider ?? providerLabel(llm) }
}
