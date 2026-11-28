import type { z } from 'zod'

export const EMBEDDING_DIMS = 1536

/**
 * A piece of evidence handed to the model. `id` is what the model must cite.
 * Ids are either chunk UUIDs (ingested sources / indexed knowledge) or
 * structured-record ids such as `metric:<uuid>` / `decision:<uuid>`.
 */
export interface SourceRecord {
  id: string
  kind: 'source' | 'decision' | 'learning' | 'assumption' | 'metric' | 'experiment'
  title: string
  text: string
  sourceType?: string | null
  url?: string | null
  author?: string | null
  date?: string | null
  documentId?: string | null
  entityId?: string | null
  /** Retrieval relevance in [0,1] if the record came from search. */
  relevance?: number
  riskScore?: number
}

export type TaskName = 'answer' | 'contradiction' | 'retro' | 'brief' | 'structure_decision' | 'suggest_signals' | 'workspace_summary' | 'meeting_extract'

/** Filled in by providers so callers can record which model actually answered. */
export interface GenerateMeta {
  provider?: string
  fallbackReason?: string
}

export interface GenerateRequest<S extends z.ZodTypeAny> {
  task: TaskName
  /** Trusted instructions (never contains untrusted text). */
  system: string
  /** Prompt body: question + fenced untrusted sources. */
  prompt: string
  schema: S
  /** Structured copy of the task input. Used by the deterministic local provider. */
  input: unknown
  temperature?: number
  maxTokens?: number
  meta?: GenerateMeta
}

export interface LLMProvider {
  readonly name: string
  readonly model: string
  generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>): Promise<z.infer<S>>
}

export interface EmbeddingProvider {
  readonly name: string
  /** Stored alongside every vector; retrieval only compares like with like. */
  readonly model: string
  /** `query` vs `document` lets providers that support task types optimise each side. */
  embed(texts: string[], kind?: 'query' | 'document'): Promise<number[][]>
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}
