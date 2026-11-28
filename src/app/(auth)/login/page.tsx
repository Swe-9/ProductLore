import Link from 'next/link'
import { redirect } from 'next/navigation'
import { DemoAccounts, type DemoWorkspaceLogins } from './demo-accounts'
import { ExploreDemoButton } from '@/components/explore-demo'
import { demoLoginsEnabled } from '@/lib/auth/demo'
import { loginAction } from '@/app/actions/auth'
import { ActionForm, SubmitButton } from '@/components/form'
import { GoogleButton, OrDivider } from '@/components/google-button'
import { Field, Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/misc'
import { AUTH_ERRORS, googleLoginEnabled } from '@/lib/auth/google-login'
import { getSessionUser } from '@/lib/auth/session'
import { env } from '@/lib/env'
import { DEMO_PASSWORD, otherTenantUser } from '@/lib/seed/demo-data'
import { DEMO_WORKSPACES } from '@/lib/seed/seed'

export const metadata = { title: 'Sign in' }


const BLURB: Record<string, string> = {
  saas: 'B2B analytics: pricing, onboarding, mobile and enterprise readiness.',
  'pm-saas': 'Team collaboration: trials, co-editing, integrations and search.',
  billing: 'Subscription billing: checkout, smart retries, tax and payouts.',
  'ai-agent': 'AI support agent: RAG, model choice, evals, pilot and cost.',
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  if (await getSessionUser()) redirect('/dashboard')
  const { next, error } = await searchParams
  const showDemo = demoLoginsEnabled()
  // Platform owners (real people) are never offered as one-click demo logins.
  const hidden = new Set(
    env()
      .PLATFORM_OWNER_EMAILS.split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  )
  const workspaces: DemoWorkspaceLogins[] = DEMO_WORKSPACES.map((w) => ({
    key: w.key,
    name: w.name.replace(' (Demo)', ''),
    blurb: BLURB[w.key] ?? '',
    accounts: (['owner', 'editor', 'viewer'] as const).flatMap((role) => w.users.filter((u) => u.role === role && !hidden.has(u.email)).map((u) => ({ email: u.email, name: u.name, role }))),
  }))
  const errorText = error ? (AUTH_ERRORS[error] ?? error) : null
  const googleHref = `/api/auth/google/start?mode=login${next ? `&next=${encodeURIComponent(next)}` : ''}`
  return (
    <div data-login>
      <h1 className="font-display text-3xl font-bold tracking-tight">Welcome back to the lore</h1>
      <p className="mt-2 text-sm text-muted-foreground">Pick up where your team left off: decisions, assumptions and the reasons behind them.</p>
      {errorText ? (
        <Alert variant="destructive" className="mt-5">
          {errorText}
        </Alert>
      ) : null}
      {showDemo ? (
        <div className="mt-6">
          <ExploreDemoButton />
        </div>
      ) : null}
      {googleLoginEnabled() ? (
        <>
          <div className="mt-6">
            <GoogleButton href={googleHref} />
          </div>
          <OrDivider label="or with email" />
        </>
      ) : showDemo ? (
        <OrDivider label="or sign in with email" />
      ) : (
        <div className="mt-6" />
      )}
      <ActionForm action={loginAction} className="flex flex-col gap-5" successToast={false}>
        <input type="hidden" name="next" value={next ?? '/dashboard'} />
        <Field label="Work email">
          <Input name="email" type="email" autoComplete="email" placeholder="you@company.com" required className="h-10" />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" placeholder="••••••••••" required className="h-10" />
        </Field>
        <SubmitButton pendingText="Signing in…" variant="brand" size="lg" className="mt-1 w-full">
          Sign in
        </SubmitButton>
      </ActionForm>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Don&apos;t have an account?{' '}
        <Link href="/signup" className="font-medium text-primary hover:underline">
          Sign up free
        </Link>
      </p>
      {showDemo ? <DemoAccounts workspaces={workspaces} onboarding={{ email: otherTenantUser.email, name: otherTenantUser.name }} password={DEMO_PASSWORD} /> : null}
    </div>
  )
}
