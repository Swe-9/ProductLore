import { z } from 'zod'
import { env } from '@/lib/env'
import { GeminiProvider } from './gemini'
import { fetchJson } from './http'
import { LocalProvider } from './local'
import { type GenerateRequest, type LLMProvider, ProviderError } from './types'

/** Extracts the first top-level JSON object from model text (tolerates code fences). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  if (start === -1) throw new ProviderError('Model returned no JSON object', true)
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return JSON.parse(text.slice(start, i + 1))
  }
  throw new ProviderError('Model returned truncated JSON', true)
}

function schemaInstructions(schema: z.ZodTypeAny): string {
  return `Respond with ONLY a JSON object matching this JSON Schema (no prose, no code fences):\n${JSON.stringify(z.toJSONSchema(schema))}`
}

/**
 * Shared generate loop for remote models: call, extract JSON, validate with
 * zod, and retry once with the validation error fed back.
 */
abstract class RemoteProvider implements LLMProvider {
  abstract readonly name: string
  abstract readonly model: string
  protected abstract complete(system: string, user: string, req: GenerateRequest<z.ZodTypeAny>): Promise<string>

  async generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>): Promise<z.infer<S>> {
    const system = `${req.system}\n\n${schemaInstructions(req.schema)}`
    let user = req.prompt
    let lastErr: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await this.complete(system, user, req)
      try {
        return req.schema.parse(extractJson(text))
      } catch (err) {
        lastErr = err
        user = `${req.prompt}\n\nYour previous reply was invalid (${(err as Error).message.slice(0, 300)}). Reply again with only valid JSON.`
      }
    }
    throw new ProviderError(`Model output failed validation: ${(lastErr as Error).message.slice(0, 300)}`, true)
  }
}

export class OpenAIProvider extends RemoteProvider {
  readonly name = 'openai'
  constructor(
    readonly model: string,
    private apiKey: string,
    private baseUrl: string,
  ) {
    super()
  }
  protected async complete(system: string, user: string, req: GenerateRequest<z.ZodTypeAny>) {
    const res = await fetchJson<{ choices: { message: { content: string | null } }[] }>(`${this.baseUrl}/chat/completions`, {
      headers: { authorization: `Bearer ${this.apiKey}` },
      body: {
        model: this.model,
        temperature: req.temperature ?? 0,
        max_tokens: req.maxTokens ?? 2000,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
    })
    return res.choices[0]?.message.content ?? ''
  }
}

export class AnthropicProvider extends RemoteProvider {
  readonly name = 'anthropic'
  constructor(
    readonly model: string,
    private apiKey: string,
    private baseUrl: string,
  ) {
    super()
  }
  protected async complete(system: string, user: string, req: GenerateRequest<z.ZodTypeAny>) {
    const res = await fetchJson<{ content: { type: string; text?: string }[] }>(`${this.baseUrl}/v1/messages`, {
      headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
      body: {
        model: this.model,
        max_tokens: req.maxTokens ?? 2000,
        temperature: req.temperature ?? 0,
        system,
        messages: [{ role: 'user', content: user }],
      },
    })
    return res.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
  }
}

export class OllamaProvider extends RemoteProvider {
  readonly name = 'ollama'
  constructor(
    readonly model: string,
    private baseUrl: string,
  ) {
    super()
  }
  protected async complete(system: string, user: string, req: GenerateRequest<z.ZodTypeAny>) {
    const res = await fetchJson<{ message: { content: string } }>(`${this.baseUrl}/api/chat`, {
      body: {
        model: this.model,
        stream: false,
        format: z.toJSONSchema(req.schema),
        options: { temperature: req.temperature ?? 0 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
    })
    return res.message.content
  }
}

/**
 * Wraps a remote model so the app never breaks: on errors, rate limits or
 * outages the call is answered by the offline extractive provider instead, and
 * the remote provider is skipped for a cool-down period. The actual provider
 * used is reported through `req.meta`.
 */
export class FallbackProvider implements LLMProvider {
  private coolUntil = 0
  private lastReason = ''
  constructor(
    readonly primary: LLMProvider,
    readonly fallback: LLMProvider = new LocalProvider(),
    private coolDownMs = 60_000,
  ) {}
  get name() {
    return this.primary.name
  }
  get model() {
    return this.primary.model
  }
  /** Human-readable status for the Settings page. */
  status(): { degraded: boolean; reason: string } {
    return { degraded: Date.now() < this.coolUntil, reason: this.lastReason }
  }
  async generate<S extends z.ZodTypeAny>(req: GenerateRequest<S>): Promise<z.infer<S>> {
    if (Date.now() >= this.coolUntil) {
      try {
        const out = await this.primary.generate(req)
        if (req.meta) req.meta.provider = providerLabel(this.primary)
        return out
      } catch (err) {
        this.lastReason = (err as Error).message.slice(0, 200)
        const retryable = !(err instanceof ProviderError) || err.retryable
        if (retryable) this.coolUntil = Date.now() + this.coolDownMs
        console.warn(`[llm] ${this.primary.name} failed, using offline fallback: ${this.lastReason}`)
      }
    }
    const out = await this.fallback.generate(req)
    if (req.meta) {
      req.meta.provider = providerLabel(this.fallback)
      req.meta.fallbackReason = `${this.primary.name} unavailable: ${this.lastReason.slice(0, 120)}`
    }
    return out
  }
}

let cached: LLMProvider | undefined
const local = new LocalProvider()

/** Which provider the environment selects (before per-workspace policy). */
export function configuredProviderName(): string {
  const e = env()
  if (e.LLM_PROVIDER === 'auto') return e.GEMINI_API_KEY ? 'gemini' : 'local'
  return e.LLM_PROVIDER
}

/** Provider registry. Swap models with LLM_PROVIDER / LLM_MODEL - no code changes. */
export function getLLM(): LLMProvider {
  if (cached) return cached
  const e = env()
  switch (configuredProviderName()) {
    case 'gemini':
      if (!e.GEMINI_API_KEY) throw new Error('LLM_PROVIDER=gemini requires GEMINI_API_KEY (free key: https://aistudio.google.com/apikey)')
      cached = new FallbackProvider(new GeminiProvider(e.LLM_MODEL ?? e.GEMINI_MODEL, e.GEMINI_API_KEY))
      break
    case 'openai':
      if (!e.OPENAI_API_KEY) throw new Error('LLM_PROVIDER=openai requires OPENAI_API_KEY')
      cached = new FallbackProvider(new OpenAIProvider(e.LLM_MODEL ?? 'gpt-4o-mini', e.OPENAI_API_KEY, e.OPENAI_BASE_URL))
      break
    case 'anthropic':
      if (!e.ANTHROPIC_API_KEY) throw new Error('LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY')
      cached = new FallbackProvider(new AnthropicProvider(e.LLM_MODEL ?? 'claude-sonnet-4-5', e.ANTHROPIC_API_KEY, e.ANTHROPIC_BASE_URL))
      break
    case 'ollama':
      cached = new FallbackProvider(new OllamaProvider(e.LLM_MODEL ?? 'llama3.1', e.OLLAMA_BASE_URL))
      break
    default:
      cached = local
  }
  return cached
}

/** The always-available offline provider. */
export function getLocalLLM(): LLMProvider {
  return local
}

let injected = false
export function setLLMForTests(p: LLMProvider | undefined) {
  cached = p
  injected = p !== undefined
}
/** True while a test has injected a provider (bypasses per-workspace keys). */
export function hasTestLLM(): boolean {
  return injected
}

export function providerLabel(p: LLMProvider): string {
  return `${p.name}:${p.model}`
}
