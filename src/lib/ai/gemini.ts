/**
 * Google Gemini (free tier by default) for generation and embeddings.
 * Uses structured output (responseJsonSchema) and still validates with zod.
 */
import { z } from 'zod'
import { env } from '@/lib/env'
import { EMBEDDING_DIMS, type EmbeddingProvider, type GenerateRequest, type LLMProvider, ProviderError } from './types'

async function geminiFetch<T>(path: string, body: unknown, apiKey: string): Promise<T> {
  const e = env()
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), e.LLM_TIMEOUT_MS)
    let res: Response
    try {
      res = await fetch(`${e.GEMINI_BASE_URL}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (err) {
      throw new ProviderError(`Gemini request failed: ${(err as Error).message}`, true)
    } finally {
      clearTimeout(timer)
    }
    if (res.ok) return (await res.json()) as T
    const text = (await res.text().catch(() => '')).slice(0, 600)
    // Free-tier capacity is spiky: retry a 503 ("high demand") once after a short pause.
    if (res.status === 503 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500))
      continue
    }
    // One short in-call retry on rate limiting if Google tells us how long to wait.
    if (res.status === 429 && attempt === 0) {
      const delay = Number(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(text)?.[1] ?? NaN)
      if (Number.isFinite(delay) && delay <= 8) {
        await new Promise((r) => setTimeout(r, delay * 1000 + 250))
        continue
      }
    }
    throw new GeminiHttpError(res.status, text)
  }
}

export class GeminiHttpError extends ProviderError {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Gemini HTTP ${status}: ${body.slice(0, 300)}`, status === 429 || status >= 500)
  }
}

/** JSON Schema for Gemini: drop meta keys it does not need. */
export function geminiSchema(schema: z.ZodTypeAny): unknown {
  const json = z.toJSONSchema(schema) as Record<string, unknown>
  delete json.$schema
  return json
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
}

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini'
  private schemaUnsupported = false
  constructor(
    readonly model: string,
    private apiKey: string,
  ) {}

  async generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>): Promise<z.infer<S>> {
    let user = req.prompt
    let lastErr: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await this.call(req, user)
      try {
        const start = text.indexOf('{')
        const end = text.lastIndexOf('}')
        if (start < 0 || end < start) throw new Error('no JSON object in reply')
        return req.schema.parse(JSON.parse(text.slice(start, end + 1)))
      } catch (err) {
        lastErr = err
        user = `${req.prompt}\n\nYour previous reply was invalid (${(err as Error).message.slice(0, 300)}). Reply again with only valid JSON.`
      }
    }
    throw new ProviderError(`Gemini output failed validation: ${(lastErr as Error).message.slice(0, 300)}`, true)
  }

  private async call(req: GenerateRequest<z.ZodTypeAny>, user: string): Promise<string> {
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.1,
      maxOutputTokens: req.maxTokens ?? 8192,
      responseMimeType: 'application/json',
    }
    if (!this.schemaUnsupported) generationConfig.responseJsonSchema = geminiSchema(req.schema)
    const body = {
      systemInstruction: { parts: [{ text: `${req.system}\n\nReply with a single JSON object only.` }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig,
    }
    let res: GeminiResponse
    try {
      res = await geminiFetch<GeminiResponse>(`models/${encodeURIComponent(this.model)}:generateContent`, body, this.apiKey)
    } catch (err) {
      // Some models reject complex schemas: fall back to JSON mode + zod validation.
      if (err instanceof GeminiHttpError && err.status === 400 && /schema/i.test(err.body) && !this.schemaUnsupported) {
        this.schemaUnsupported = true
        return this.call(req, user)
      }
      throw err
    }
    if (res.promptFeedback?.blockReason) throw new ProviderError(`Gemini blocked the prompt: ${res.promptFeedback.blockReason}`, false)
    const text = (res.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
    if (!text) throw new ProviderError(`Gemini returned no content (${res.candidates?.[0]?.finishReason ?? 'unknown'})`, true)
    return text
  }
}

export class GeminiEmbedding implements EmbeddingProvider {
  readonly name = 'gemini'
  constructor(
    readonly model: string,
    private apiKey: string,
  ) {}

  async embed(texts: string[], kind: 'query' | 'document' = 'document'): Promise<number[][]> {
    const out: number[][] = []
    for (let i = 0; i < texts.length; i += 100) {
      const batch = texts.slice(i, i + 100)
      const res = await geminiFetch<{ embeddings: { values: number[] }[] }>(
        `models/${encodeURIComponent(this.model)}:batchEmbedContents`,
        {
          requests: batch.map((t) => ({
            model: `models/${this.model}`,
            content: { parts: [{ text: t.slice(0, 8000) }] },
            taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
            outputDimensionality: EMBEDDING_DIMS,
          })),
        },
        this.apiKey,
      )
      if (res.embeddings?.length !== batch.length) throw new ProviderError('Gemini returned a wrong number of embeddings', true)
      for (const e of res.embeddings) {
        const norm = Math.sqrt(e.values.reduce((a, x) => a + x * x, 0)) || 1
        out.push(e.values.map((x) => x / norm))
      }
    }
    return out
  }
}
