/**
 * Workspace templates offered when creating a new workspace. Each template is
 * one of the complete demo projects; its counts are computed from the pack so
 * the card always matches what gets created.
 */
import { PACKS, type Pack } from './packs'

export interface WorkspaceTemplate {
  key: Pack['key']
  name: string
  tagline: string
  areas: string[]
  counts: { decisions: number; assumptions: number; experiments: number; sources: number }
  sourceKinds: string[]
  sampleQuestion: string
}

const QUESTIONS: Record<Pack['key'], string> = {
  saas: 'Why did we move to usage-based pricing?',
  'pm-saas': 'Why did we shorten the free trial to 14 days?',
  billing: 'Why did we buy a tax API instead of building one?',
  'ai-agent': 'Why did we use RAG instead of fine-tuning?',
}

export const TEMPLATE_ORDER: Pack['key'][] = ['saas', 'pm-saas', 'billing', 'ai-agent']

export function workspaceTemplates(): WorkspaceTemplate[] {
  return TEMPLATE_ORDER.map((k) => {
    const p = PACKS[k]
    return {
      key: k,
      name: p.name,
      tagline: p.tagline,
      areas: p.areas.map((a) => a.name),
      counts: { decisions: p.decisions.length, assumptions: p.assumptions.length, experiments: p.experiments.length, sources: p.docs.length },
      sourceKinds: [...new Set(p.docs.map((d) => d.sourceType))],
      sampleQuestion: QUESTIONS[k],
    }
  })
}
