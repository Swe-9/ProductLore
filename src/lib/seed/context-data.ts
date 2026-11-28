/**
 * Extra context for the demo workspaces: a description for every task (why it
 * exists and what "done" means), the product area of each task, a real
 * description for the default area, a team avatar for every demo person, and
 * extra comment threads on assumptions and experiments. Applied by
 * `addContext()` in seed.ts, idempotently, so it also back-fills existing demos.
 */
import type { Pack } from './packs'

/**
 * Formal illustrated avatars (business attire, calm expressions) for every
 * demo person; the seed is the variant picked for each person.
 */
export const DEMO_AVATARS: Record<string, string> = {
  'emily@analytics.example': 'style:professional:Emily Carter-9',
  'jake@analytics.example': 'style:professional:Jake Morgan-6',
  'olivia@analytics.example': 'style:professional:Olivia Brooks-5',
  'ryan@supportai.example': 'style:professional:Ryan Mitchell-10',
  'ashley@supportai.example': 'style:professional:Ashley Cooper-8',
  'chris@projects.example': 'style:professional:Chris Walker-4',
  'natalie@projects.example': 'style:professional:Natalie Reed-9',
  'brandon@projects.example': 'style:professional:Brandon Hayes-1',
  'kim@billing.example': 'style:professional:Kimberly Ward-3',
  'justin@billing.example': 'style:professional:Justin Cole-8',
  'amanda@billing.example': 'style:professional:Amanda Gray-3',
  'sam@sandbox.example': 'style:professional:Sam Taylor-7',
}

export interface DemoContext {
  general: string
  /** Task title -> [area name, description]. */
  tasks: Record<string, [string | null, string]>
  /** `experiment` threads are posted on the experiment's decision (comments attach to tasks, decisions and assumptions). */
  comments: { on: 'assumption' | 'experiment'; match: string; thread: { by: string; text: string }[] }[]
}

export const DEMO_CONTEXT: Record<Pack['key'], DemoContext> = {
  saas: {
    general: 'Cross-team work that does not belong to one area: analytics, internal tooling and the weekly product review.',
    tasks: {
      'Draft fixed-price plan allowance options': ['Pricing & Packaging', 'Three allowance tiers (events per year) for the fixed-price annual plan, with overage terms. Input for the pilot offer to the five renewing accounts. Done when finance and sales sign off on one option.'],
      'Pick five renewing enterprise accounts for the pilot': ['Pricing & Packaging', 'Shortlist accounts renewing in Q1 2027 that asked for predictable pricing. Mix of usage levels so the pilot tells us whether heavy users still prefer flat fees.'],
      'Ship connection helper to remaining 50% of workspaces': ['Onboarding', 'Roll out after the 50% test reads out. Gate on connection success rate staying above 80% and support tickets about credentials not increasing.'],
      'Validate warehouse credentials before save': ['Onboarding', 'Test the connection with the entered credentials and show the exact failing step (network, auth, permissions) before saving. The top cause of failed setups in the onboarding research.'],
      'Publish the security trust page': ['Enterprise Readiness', 'Public page with sub-processors, data residency, encryption and the SOC 2 timeline. Sales asked for it to shorten security reviews.'],
      'Kick off SOC 2 Type II observation window': ['Enterprise Readiness', 'Auditor engaged; controls evidence collection starts. The observation window must start this month to have the report before the Q2 renewals.'],
      'SCIM provisioning spike': ['Enterprise Readiness', 'Two-day spike: what it takes to support SCIM user provisioning with Okta and Azure AD. Several enterprise deals ask for it after SSO.'],
      'Usage forecast widget on the billing page': ['Pricing & Packaging', 'Show projected usage and cost for the current period, so usage pricing feels predictable. Tests the assumption that report runs are a unit customers understand.'],
      'Usage meter on the account page': ['Pricing & Packaging', 'Live counter of report runs this period against the plan allowance. Shipped with the usage-pricing launch.'],
      'Overage email copy': ['Pricing & Packaging', 'Emails at 80% and 100% of allowance, plus the overage notice. Reviewed with support to avoid surprise-bill tickets.'],
      'Billing FAQ for usage pricing': ['Pricing & Packaging', 'Help-center article explaining report runs, allowances and overages, linked from the billing page.'],
      'Sales one-pager for usage plans': ['Pricing & Packaging', 'One page for sales comparing seat and usage plans, with worked examples for small, mid and large teams.'],
      'Connection helper A/B test setup': ['Onboarding', 'Feature flag, 50/50 split by workspace and the dashboard for connection success rate and time to first dashboard.'],
      'Sample dashboard template': ['Onboarding', 'A pre-built dashboard on sample data so new users see value before connecting their own warehouse.'],
      'Warehouse error messages in plain English': ['Onboarding', 'Rewrite the 20 most common warehouse connection errors as plain-English fixes with a link to the right doc.'],
    },
    comments: [
      { on: 'assumption', match: 'Enterprise buyers prefer usage-based billing%', thread: [
        { by: 'jake', text: 'The renewal survey contradicts this: 54% of enterprise buyers asked for a predictable flat annual fee. Should we lower the confidence?' },
        { by: 'emily', text: 'Yes. Leaving it at risk until the fixed-price pilot reads out in March. @jake please link the survey as evidence.' },
      ] },
      { on: 'experiment', match: 'Warehouse connection helper%', thread: [
        { by: 'jake', text: 'Week 2: connection success is 81% vs 64% in control. Time to first dashboard is down by about a day.' },
        { by: 'emily', text: 'Great. Let it run the full six weeks before we ship to everyone.' },
      ] },
    ],
  },
  'ai-agent': {
    general: 'Shared infrastructure for the support agent: logging, the provider abstraction and on-call runbooks.',
    tasks: {
      'Roll the 6k token budget out behind a flag': ['Launch & Operations', 'Cap retrieved context at 6k tokens per ticket for 20% of traffic. Cost per ticket must drop at least 25% with no more than a 2-point accuracy drop on the eval set.'],
      'Weekly eval-set accuracy check for token budget': ['Evals & Safety', 'Run the 300-ticket eval set every Monday on both arms of the token-budget test and post the comparison in #agent-ops.'],
      'Assign owners to every help-center section': ['Evals & Safety', 'Each help-center section gets an owner who reviews flagged stale articles monthly. Replaces excluding stale articles from retrieval.'],
      'Flag help-center articles older than 12 months': ['Evals & Safety', 'Mark articles not updated in 12 months so the agent lowers their weight and owners get a review task.'],
      'Scope read-only billing intents': ['Discovery & Scope', 'Which billing questions the agent could answer read-only (invoice copies, next charge date, plan limits) and which must always go to a person.'],
      'Add red-team suite to nightly CI': ['Evals & Safety', '120 prompt-injection and data-exfiltration cases run nightly; any regression blocks the release.'],
      'Nightly eval job': ['Evals & Safety', 'Scheduled run of the 300-ticket eval set against the current prompt and model, with results stored per run.'],
      'Eval dashboard v1': ['Evals & Safety', 'Accuracy, citation rate, handoff rate and cost per ticket over time, per prompt version.'],
      'Prompt-injection test cases': ['Evals & Safety', 'First 60 red-team cases from real tickets and public jailbreak lists.'],
      'Stale article detector': ['Evals & Safety', 'Finds help-center articles contradicted by newer ones or older than 12 months.'],
      'Article owner field': ['Evals & Safety', 'Owner and last-reviewed date on every help-center section, synced from the CMS.'],
      'Answer citation links in the widget': ['Architecture & Models', 'Every agent answer links to the help-center articles it used, so customers and agents can check it.'],
    },
    comments: [
      { on: 'assumption', match: 'Help-center articles are accurate%', thread: [
        { by: 'ashley', text: 'The pilot readout found 14% of wrong answers came from outdated articles. This one is not holding.' },
        { by: 'ryan', text: 'Agreed, marking it invalidated. The owner-per-section decision replaces it.' },
      ] },
      { on: 'experiment', match: 'Token budget A/B%', thread: [{ by: 'ashley', text: 'First week: cost per ticket down 31%, accuracy down 0.8 points. Within the guardrail so far.' }] },
    ],
  },
  'pm-saas': {
    general: 'Platform work shared across squads: design system, analytics events and release tooling.',
    tasks: {
      'Batch search index updates per project': ['Performance & Reliability', 'Group index writes per project and flush every 2 seconds instead of on every edit. Should cut p95 search latency for large workspaces below 300 ms.'],
      'Large-workspace search latency dashboard': ['Performance & Reliability', 'p50 / p95 search latency split by workspace size, so we can measure the batching change before and after.'],
      'Default 30-day trial for teams over 20 seats': ['Trials & Growth', 'Large teams converted better with a longer evaluation in the trial readout. Keep 14 days for everyone else.'],
      'Guest access permission model': ['Collaboration', 'Read-only guests per project: what they can see, comment on and export. Needed for the agency guest-access pilot.'],
      'Presence avatars on task descriptions': ['Collaboration', 'Show who else is viewing or editing a task description, as part of real-time co-editing.'],
      'Calendar sync conflict rules for moved meetings': ['Integrations', 'When a meeting moves in Google or Outlook after a task was scheduled from it, decide which side wins. Agreed in the growth sync: the calendar wins for time, Productlore wins for the task title and assignee.'],
      'Chat integration discovery interviews': ['Integrations', 'Ten interviews to size demand for a chat integration against calendar sync, after the calendar decision was put up for review.'],
      'Presence service load test': ['Collaboration', 'Load test presence at 5k concurrent editors per workspace before the co-editing launch.'],
      'Comment threading UI': ['Collaboration', 'Threaded replies on task comments, shipped with co-editing.'],
      'Mentions in task descriptions': ['Collaboration', 'Type @ to mention someone in a description; they get a notification.'],
      'Trial length experiment setup': ['Trials & Growth', 'Randomize new signups to 14 or 30 days, track activation and conversion at day 45.'],
      'Seat-count segment in analytics': ['Trials & Growth', 'Segment trial conversion by team size so the readout can compare small and large teams.'],
      'Trial reminder emails': ['Trials & Growth', 'Reminders at day 7 and 2 days before the trial ends, with the team’s activity summary.'],
    },
    comments: [
      { on: 'assumption', match: 'A dedicated search cluster keeps p95%', thread: [
        { by: 'natalie', text: 'Large workspaces are at 620 ms p95 since the cluster move. The cluster alone does not hold this.' },
        { by: 'chris', text: 'Index batching is the fix we are betting on. Let us re-check this after it ships.' },
      ] },
      { on: 'experiment', match: 'Two-way calendar sync beta%', thread: [{ by: 'natalie', text: 'Weekly active use is 38% of beta teams, below the 50% we predicted. Worth discussing at the growth sync.' }] },
    ],
  },
  billing: {
    general: 'Billing platform foundations shared by every team: the ledger, webhooks and the merchant dashboard shell.',
    tasks: {
      'Spread retries across a 6-hour window per issuer': ['Dunning & Recovery', 'Retry failed payments at different times within a 6-hour window per issuer instead of all at once, to avoid tripping issuer velocity rules.'],
      'In-app card update banner': ['Dunning & Recovery', 'Banner in the merchant dashboard for customers with a failing card, linking to the hosted card-update page.'],
      'Interview five more enterprise merchants on reconciliation': ['Payouts & Reporting', 'Validate that enterprise merchants reconcile payouts manually today and how long it takes, before building the report.'],
      'Reconciliation export prototype on the new ledger': ['Payouts & Reporting', 'CSV export matching each payout to its charges, refunds and fees, built on the new ledger tables.'],
      'Show next payout date on the dashboard': ['Payouts & Reporting', 'Next payout date and amount on the dashboard home. The top payout question in support tickets.'],
      'Buyer-language PDF invoices': ['Tax & Compliance', 'Generate invoices in the buyer’s language for the EU locales we support, keeping sequential numbering.'],
      'Payout schedule API': ['Payouts & Reporting', 'Endpoint returning upcoming payout dates and amounts for a merchant.'],
      'Payout date email': ['Payouts & Reporting', 'Email the day before each payout with the amount and the bank account it goes to.'],
      'Payout calendar export': ['Payouts & Reporting', 'iCal feed of upcoming payouts for finance teams.'],
      'Retry schedule config': ['Dunning & Recovery', 'Per-merchant retry schedule settings, with smart retries as the default.'],
      'Issuer decline code mapping': ['Dunning & Recovery', 'Map issuer decline codes to retry or do-not-retry, so hard declines stop immediately.'],
      'Card updater integration': ['Dunning & Recovery', 'Automatic card updates from the networks before retrying, so expired cards recover silently.'],
    },
    comments: [
      { on: 'assumption', match: 'Smart retries recover more failed payments%', thread: [
        { by: 'justin', text: 'Approval rates dipped 1.4 points at two issuers after smart retries went live. Retry timing looks like the cause.' },
        { by: 'kim', text: 'That is why we are testing the 6-hour spread. @justin keep this one at risk until the test reads out.' },
      ] },
      { on: 'experiment', match: 'Spread retries across a 6-hour window%', thread: [{ by: 'justin', text: 'Approval rate back to baseline at both issuers in week one. Recovery rate is up 3 points.' }] },
    ],
  },
}
