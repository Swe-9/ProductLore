import 'server-only'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { ZodError } from 'zod'
import { AccountError } from '@/lib/auth/accounts'
import { DemoRestrictedError } from '@/lib/auth/demo'
import { AuthorizationError } from '@/lib/auth/session'
import { IntegrationError } from '@/lib/integrations/manage'
import { SampleError } from '@/lib/seed/packs'
import { NotFoundError } from '@/lib/services/records'

export interface FormState {
  ok?: boolean
  error?: string
  message?: string
  fieldErrors?: Record<string, string>
}

export const initialFormState: FormState = {}

interface Outcome {
  redirectTo?: string
  revalidate?: string[]
  message?: string
}

/**
 * Wraps a server action: maps validation / authorization / database permission
 * errors to user-facing messages (never leaking internals), then performs
 * revalidation and redirects outside the try block.
 */
export async function runAction(fn: () => Promise<Outcome | void>): Promise<FormState> {
  let outcome: Outcome | void
  try {
    outcome = await fn()
  } catch (err) {
    return toFormState(err)
  }
  for (const p of outcome?.revalidate ?? []) revalidatePath(p)
  if (outcome?.redirectTo) redirect(outcome.redirectTo)
  return { ok: true, message: outcome?.message }
}

/** Field names as people read them. */
const FIELD_LABEL: Record<string, string> = {
  title: 'Title', name: 'Name', email: 'Email', password: 'Password', newPassword: 'New password', content: 'Content', statement: 'Statement',
  workspaceName: 'Workspace name', reviewDate: 'Review date', decidedAt: 'Decision date', startDate: 'Start date', endDate: 'End date', dueDate: 'Due date',
  confidence: 'Confidence', capacity: 'Capacity', estimate: 'Estimate', url: 'Link', file: 'File', body: 'Comment', choice: 'Choice', rationale: 'Rationale',
  hypothesis: 'Hypothesis', apiKey: 'API key', baseUrl: 'Site URL', question: 'Question',
}

/** Turns a validation issue into a sentence (no "title: Too small: expected string to have >=1 characters"). */
export function friendlyIssue(issue: { path: PropertyKey[]; message: string; code?: string; minimum?: unknown; maximum?: unknown; origin?: string }): string {
  const key = String(issue.path.at(-1) ?? '')
  const field = FIELD_LABEL[key] ?? (key ? key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()) : '')
  const custom = issue.code === 'custom' || !/^(Too small|Too big|Invalid|Required|Expected)/.test(issue.message)
  if (custom) return issue.message
  if (issue.code === 'too_small') {
    if (issue.origin === 'string') return Number(issue.minimum) <= 1 ? `${field || 'This field'} is required.` : `${field || 'This field'} must be at least ${issue.minimum} characters.`
    if (issue.origin === 'number') return `${field || 'The value'} must be at least ${issue.minimum}.`
    if (issue.origin === 'array') return `Add at least ${issue.minimum} ${field ? field.toLowerCase() : 'item'}.`
  }
  if (issue.code === 'too_big') {
    if (issue.origin === 'string') return `${field || 'This field'} must be ${issue.maximum} characters or fewer.`
    if (issue.origin === 'number') return `${field || 'The value'} must be ${issue.maximum} or less.`
  }
  if (/email/i.test(issue.message)) return 'Enter a valid email address.'
  if (/url/i.test(issue.message)) return `${field || 'The link'} must be a full web address (https://…).`
  if (/date|datetime/i.test(issue.message) || /date/i.test(key)) return `${field || 'The date'} is not a valid date.`
  if (/uuid/i.test(issue.message)) return 'That item could not be found. Reload the page and try again.'
  return field ? `${field} is not valid.` : 'Please check the form and try again.'
}

export function toFormState(err: unknown): FormState {
  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of err.issues) {
      const key = issue.path.join('.') || 'form'
      fieldErrors[key] ??= issue.message
    }
    const first = err.issues[0]
    return { error: first ? friendlyIssue(first) : 'Please check the form and try again.', fieldErrors }
  }
  if (err instanceof DemoRestrictedError || err instanceof AuthorizationError || err instanceof AccountError || err instanceof NotFoundError || err instanceof IntegrationError || err instanceof SampleError) return { error: err.message }
  const code = (err as { code?: string }).code
  if (code === '42501') return { error: 'You do not have permission to do that in this workspace.' }
  if (code === '23505') return { error: 'That already exists.' }
  if (code === '23503') return { error: 'A referenced record does not exist in this workspace.' }
  if (code === '23514' || code === '22P02' || code === '22007') return { error: (err as Error).message.includes('owner') ? (err as Error).message : 'Some values are invalid.' }
  console.error('[action] unexpected error', err)
  return { error: 'Something went wrong. Please try again.' }
}

export function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === 'string' ? v : ''
}

export function lines(fd: FormData, key: string): string[] {
  return str(fd, key)
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
}
