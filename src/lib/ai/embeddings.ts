import { env } from '@/lib/env'
import { contentTerms } from '@/lib/text/tokens'
import { GeminiEmbedding } from './gemini'
import { EMBEDDING_DIMS, type EmbeddingProvider, ProviderError } from './types'
import { fetchJson } from './http'

function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function normalize(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0))
  return norm === 0 ? v : v.map((x) => x / norm)
}

/**
 * Deterministic, offline embedding: signed feature hashing of stemmed content
 * terms and bigrams. Captures lexical similarity only, which is sufficient for
 * development, CI and the demo. Use `openai` or `ollama` in production for
 * semantic recall.
 */
export class LocalHashEmbedding implements EmbeddingProvider {
  readonly name = 'local'
  readonly model = 'local-hash-v1'
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => {
      const v = new Array<number>(EMBEDDING_DIMS).fill(0)
      const terms = contentTerms(t)
      const add = (feature: string, w: number) => {
        const h = fnv1a(feature)
        v[h % EMBEDDING_DIMS]! += (h & 0x80000000 ? -1 : 1) * w
      }
      for (const term of terms) add(`u:${term}`, 1)
      for (let i = 0; i + 1 < terms.length; i++) add(`b:${terms[i]}_${terms[i + 1]}`, 0.5)
      return normalize(v)
    })
  }
}

export class OpenAIEmbedding implements EmbeddingProvider {
  readonly name = 'openai'
  constructor(
    readonly model: string,
    private apiKey: string,
    private baseUrl: string,
  ) {}
  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = []
    for (let i = 0; i < texts.length; i += 64) {
      const batch = texts.slice(i, i + 64)
      const res = await fetchJson<{ data: { embedding: number[]; index: number }[] }>(`${this.baseUrl}/embeddings`, {
        headers: { authorization: `Bearer ${this.apiKey}` },
        body: { model: this.model, input: batch, dimensions: EMBEDDING_DIMS },
      })
      out.push(...res.data.sort((a, b) => a.index - b.index).map((d) => fit(d.embedding)))
    }
    return out
  }
}

export class OllamaEmbedding implements EmbeddingProvider {
  readonly name = 'ollama'
  constructor(
    readonly model: string,
    private baseUrl: string,
  ) {}
  async embed(texts: string[]): Promise<number[][]> {
    const res = await fetchJson<{ embeddings: number[][] }>(`${this.baseUrl}/api/embed`, { body: { model: this.model, input: texts } })
    return res.embeddings.map(fit)
  }
}

/** Zero-pad (cosine-preserving) or reject vectors that do not match the column width. */
function fit(v: number[]): number[] {
  if (v.length === EMBEDDING_DIMS) return v
  if (v.length < EMBEDDING_DIMS) return normalize([...v, ...new Array<number>(EMBEDDING_DIMS - v.length).fill(0)])
  throw new ProviderError(`Embedding has ${v.length} dims; maximum supported is ${EMBEDDING_DIMS}`, false)
}

let cached: EmbeddingProvider | undefined
const localEmbedder = new LocalHashEmbedding()

export function getEmbedder(): EmbeddingProvider {
  if (cached) return cached
  const e = env()
  const choice = e.EMBEDDING_PROVIDER === 'auto' ? (e.GEMINI_API_KEY ? 'gemini' : 'local') : e.EMBEDDING_PROVIDER
  switch (choice) {
    case 'gemini':
      if (!e.GEMINI_API_KEY) throw new Error('EMBEDDING_PROVIDER=gemini requires GEMINI_API_KEY')
      cached = new GeminiEmbedding(e.EMBEDDING_MODEL ?? e.GEMINI_EMBEDDING_MODEL, e.GEMINI_API_KEY)
      break
    case 'openai':
      if (!e.OPENAI_API_KEY) throw new Error('EMBEDDING_PROVIDER=openai requires OPENAI_API_KEY')
      cached = new OpenAIEmbedding(e.EMBEDDING_MODEL ?? 'text-embedding-3-small', e.OPENAI_API_KEY, e.OPENAI_BASE_URL)
      break
    case 'ollama':
      cached = new OllamaEmbedding(e.EMBEDDING_MODEL ?? 'nomic-embed-text', e.OLLAMA_BASE_URL)
      break
    default:
      cached = localEmbedder
  }
  return cached
}

export function getLocalEmbedder(): EmbeddingProvider {
  return localEmbedder
}

let injected = false
export function setEmbedderForTests(p: EmbeddingProvider | undefined) {
  cached = p
  injected = p !== undefined
}
export function hasTestEmbedder(): boolean {
  return injected
}
