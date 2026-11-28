import { z } from 'zod'

/**
 * Centralised, validated configuration. Import `env()` lazily (not at module
 * top level) so `next build` can run without production secrets.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url().default('postgres://postgres:postgres@127.0.0.1:54320/postgres'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /** A query with no reply after this long fails (and its connection is discarded) instead of hanging. */
  DATABASE_QUERY_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),
  DATABASE_SSL: z.enum(['disable', 'require', 'no-verify']).default('disable'),
  APP_URL: z.string().url().default('http://localhost:3100'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  /** base64-encoded 32-byte key used to encrypt connector credentials (AES-256-GCM). */
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  ALLOW_SIGNUP: z.enum(['true', 'false']).default('true'),
  /**
   * Comma-separated emails of existing accounts that are made co-owners of every
   * demo workspace by the seed (e.g. the product owner). Never listed on the
   * login page; they sign in with their own password or Google.
   */
  PLATFORM_OWNER_EMAILS: z.string().default(''),

  /**
   * auto (default) = Gemini when GEMINI_API_KEY is set, otherwise the offline
   * extractive provider. Remote providers always fall back to `local` on
   * errors / rate limits so the app keeps working.
   */
  LLM_PROVIDER: z.enum(['auto', 'gemini', 'local', 'openai', 'anthropic', 'ollama']).default('auto'),
  LLM_MODEL: z.string().optional(),
  EMBEDDING_PROVIDER: z.enum(['auto', 'gemini', 'local', 'openai', 'ollama']).default('auto'),
  EMBEDDING_MODEL: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-flash-lite-latest'),
  GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-001'),
  GEMINI_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  OLLAMA_BASE_URL: z.string().url().default('http://127.0.0.1:11434'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),

  /** Chunks at or above this prompt-injection risk score are quarantined from LLM context. */
  QUARANTINE_RISK_THRESHOLD: z.coerce.number().min(0).max(1).default(0.7),

  WORKER_POLL_MS: z.coerce.number().int().min(200).default(2000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  WATCH_INTERVAL_MINUTES: z.coerce.number().int().min(1).default(60),
  CONNECTOR_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(30),
  /** IANA time zone that defines "today" (timeline, cycles, overdue tasks, greetings). */
  APP_TIMEZONE: z
    .string()
    .default('Asia/Kolkata')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz })
        return true
      } catch {
        return false
      }
    }, 'APP_TIMEZONE must be an IANA time zone such as Asia/Kolkata'),

  /** Optional outbound webhook (e.g. Slack incoming webhook) for owner notifications. */
  NOTIFY_WEBHOOK_URL: z.string().url().optional(),

  // --- Google Drive (OAuth web client; redirect URI = APP_URL/api/integrations/google/callback)
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_AUTH_URL: z.string().url().default('https://accounts.google.com/o/oauth2/v2/auth'),
  GOOGLE_TOKEN_URL: z.string().url().default('https://oauth2.googleapis.com/token'),
  GOOGLE_API_BASE: z.string().url().default('https://www.googleapis.com'),
  LINEAR_API_URL: z.string().url().default('https://api.linear.app/graphql'),
  NOTION_API_URL: z.string().url().default('https://api.notion.com/v1'),

  // --- Slack app (see docs/integrations.md and slack-app-manifest.yml)
  /** App-level token (xapp-...) with connections:write. Enables Socket Mode in the worker: no public URL needed. */
  SLACK_APP_TOKEN: z.string().optional(),
  /** Verifies HTTP requests to /api/slack/* (production HTTP mode). */
  SLACK_SIGNING_SECRET: z.string().optional(),
  /** Optional: enables the "Add to Slack" OAuth button (requires an https APP_URL). */
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_API_BASE: z.string().url().default('https://slack.com/api'),
})

export type Env = z.infer<typeof schema>

let cached: Env | undefined

export function env(): Env {
  if (cached) return cached
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''))
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid environment configuration:\n${issues}`)
  }
  cached = parsed.data
  return cached
}

/** Test helper: forget cached env so tests can change process.env. */
export function resetEnvCache() {
  cached = undefined
}
