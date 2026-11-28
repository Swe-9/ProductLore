/**
 * The shared "Explore the demo" account. Anyone can open it from the sign-in
 * and sign-up pages (only when demo logins are enabled), so it may use every
 * product feature, but not the few account / workspace actions that would
 * break the demo for the next visitor.
 */
import { demoExplorer } from '@/lib/seed/demo-data'

export const demoLoginsEnabled = () => process.env.NODE_ENV !== 'production' || process.env.SHOW_DEMO_LOGINS === 'true'

export const isDemoExplorer = (email: string | null | undefined) => (email ?? '').toLowerCase() === demoExplorer.email

export class DemoRestrictedError extends Error {
  constructor(what: string) {
    super(`${what} is turned off for the shared demo account. Create your own workspace to try it.`)
    this.name = 'DemoRestrictedError'
  }
}

/** Throws for the shared demo account. */
export function assertNotDemo(user: { email: string }, what: string) {
  if (isDemoExplorer(user.email)) throw new DemoRestrictedError(what)
}
