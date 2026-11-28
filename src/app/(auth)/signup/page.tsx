import Link from 'next/link'
import { signupAction } from '@/app/actions/auth'
import { ExploreDemoButton } from '@/components/explore-demo'
import { demoLoginsEnabled } from '@/lib/auth/demo'
import { ActionForm, SubmitButton } from '@/components/form'
import { GoogleButton, OrDivider } from '@/components/google-button'
import { Field, Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/misc'
import { AUTH_ERRORS, googleLoginEnabled } from '@/lib/auth/google-login'

export const metadata = { title: 'Create account' }

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string; error?: string }> }) {
  const { invite, error } = await searchParams
  const googleHref = `/api/auth/google/start?mode=signup${invite ? `&invite=${encodeURIComponent(invite)}` : ''}`
  const errorText = error ? (AUTH_ERRORS[error] ?? error) : null
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{invite ? 'Join your team' : 'Create your workspace'}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{invite ? 'Create an account to accept the invitation.' : 'Set up a private workspace for your team. It is free to start and needs no credit card.'}</p>
      {errorText ? (
        <Alert variant="destructive" className="mt-5">
          {errorText}
        </Alert>
      ) : null}
      {!invite && demoLoginsEnabled() ? (
        <div className="mt-6">
          <p className="mb-2 text-xs text-muted-foreground">Not ready yet? Look around first.</p>
          <ExploreDemoButton />
        </div>
      ) : null}
      {googleLoginEnabled() ? (
        <>
          <div className="mt-6">
            <GoogleButton href={googleHref} label="Sign up with Google" />
            <p className="mt-1.5 text-center text-[11px] text-muted-foreground">No password to remember. We only use your name and email.</p>
          </div>
          <OrDivider label="or with email" />
        </>
      ) : (
        <OrDivider label="or sign up with email" />
      )}
      <ActionForm action={signupAction} className="flex flex-col gap-5" successToast={false}>
        {invite ? <input type="hidden" name="invite" value={invite} /> : null}
        <Field label="Your name">
          <Input name="name" autoComplete="name" placeholder="Jordan Smith" required maxLength={120} className="h-10" />
        </Field>
        <Field label="Work email">
          <Input name="email" type="email" autoComplete="email" placeholder="you@company.com" required className="h-10" />
        </Field>
        <Field label="Password" hint="At least 10 characters, with a number or symbol.">
          <Input name="password" type="password" autoComplete="new-password" required minLength={10} className="h-10" />
        </Field>
        {invite ? null : (
          <Field label="Team or workspace name" hint="You can change it later.">
            <Input name="workspaceName" placeholder="Growth Product Team" required maxLength={120} className="h-10" />
          </Field>
        )}
        <SubmitButton pendingText="Creating…" variant="brand" size="lg" className="mt-1 w-full">
          {invite ? 'Create account & join' : 'Create workspace'}
        </SubmitButton>
      </ActionForm>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  )
}
