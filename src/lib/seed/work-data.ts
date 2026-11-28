/**
 * Demo tasks and meetings for each demo workspace. Tasks reference decisions,
 * assumptions and experiments by their pack keys; owners by user key.
 */
import type { Pack } from './packs'

export interface DemoTask {
  title: string
  status: 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done'
  priority: 'urgent' | 'high' | 'medium' | 'low'
  assignee: string
  dueInDays: number | null
  estimate?: number
  decision?: string
  assumption?: string
  experiment?: string
  labels?: string[]
  blockedBy?: number
}

export interface DemoMeeting {
  title: string
  attendees: string[]
  daysAgo: number
  area: string
  transcript: string
}

export const DEMO_WORK: Record<Pack['key'], { tasks: DemoTask[]; meeting: DemoMeeting }> = {
  saas: {
    tasks: [
      { title: 'Draft fixed-price plan allowance options', status: 'in_progress', priority: 'high', assignee: 'emily', dueInDays: 5, estimate: 3, decision: 'fixed-price', assumption: 'enterprise-usage', labels: ['pricing'] },
      { title: 'Pick five renewing enterprise accounts for the pilot', status: 'todo', priority: 'high', assignee: 'jake', dueInDays: 12, estimate: 2, decision: 'fixed-price', experiment: 'fixed-price-pilot', labels: ['pricing'], blockedBy: 0 },
      { title: 'Ship connection helper to remaining 50% of workspaces', status: 'backlog', priority: 'medium', assignee: 'jake', dueInDays: 30, estimate: 5, decision: 'connection-helper', experiment: 'helper-exp', labels: ['onboarding'] },
      { title: 'Validate warehouse credentials before save', status: 'in_review', priority: 'medium', assignee: 'jake', dueInDays: 2, estimate: 5, decision: 'connection-helper', labels: ['onboarding'] },
      { title: 'Publish the security trust page', status: 'done', priority: 'high', assignee: 'emily', dueInDays: -6, estimate: 3, decision: 'soc2-now', labels: ['enterprise'] },
      { title: 'Kick off SOC 2 Type II observation window', status: 'in_progress', priority: 'urgent', assignee: 'emily', dueInDays: -1, estimate: 8, decision: 'soc2-now', labels: ['enterprise'] },
      { title: 'SCIM provisioning spike', status: 'backlog', priority: 'low', assignee: 'jake', dueInDays: null, estimate: 5, decision: 'soc2-now', labels: ['enterprise'] },
      { title: 'Usage forecast widget on the billing page', status: 'todo', priority: 'medium', assignee: 'jake', dueInDays: 20, estimate: 3, decision: 'usage-pricing', assumption: 'reports-value', labels: ['pricing'] },
    ],
    meeting: {
      title: 'Pricing council - fixed-price pilot',
      attendees: ['Emily Carter', 'Jake Morgan', 'Laura Hughes'],
      daysAgo: 3,
      area: 'pricing',
      transcript: `Emily Carter: The October survey is pretty clear, enterprise procurement wants a predictable annual number.
Laura Hughes: Finance agrees. Variable invoices keep getting stuck in approval.
Jake Morgan: But SMB customers still like usage pricing, 71% said it feels fair.
Emily Carter: So we decided to keep usage pricing for SMB and pilot a fixed-price annual plan with five enterprise renewals.
Jake Morgan: We assume a 20% allowance buffer is enough so heavy users don't hit overages in year one.
Laura Hughes: I'll model the revenue impact of the allowance by Friday.
Jake Morgan: I'll pull the list of renewing enterprise accounts for Q1.
Emily Carter: Do we grandfather existing committed-use customers?`,
    },
  },
  'ai-agent': {
    tasks: [
      { title: 'Roll the 6k token budget out behind a flag', status: 'in_progress', priority: 'urgent', assignee: 'ashley', dueInDays: 3, estimate: 5, decision: 'token-budget', assumption: 'cost', experiment: 'token-exp', labels: ['cost'] },
      { title: 'Weekly eval-set accuracy check for token budget', status: 'todo', priority: 'high', assignee: 'ashley', dueInDays: 7, estimate: 2, decision: 'token-budget', experiment: 'token-exp', labels: ['evals'] },
      { title: 'Assign owners to every help-center section', status: 'in_review', priority: 'high', assignee: 'ryan', dueInDays: 4, estimate: 3, decision: 'freshness-owners', assumption: 'help-center-fresh', labels: ['content'] },
      { title: 'Flag help-center articles older than 12 months', status: 'done', priority: 'medium', assignee: 'ashley', dueInDays: -10, estimate: 3, decision: 'freshness-owners', labels: ['content'] },
      { title: 'Scope read-only billing intents', status: 'backlog', priority: 'medium', assignee: 'ryan', dueInDays: 25, estimate: 5, decision: 'billing-tier2', experiment: 'billing-pilot', labels: ['scope'], blockedBy: 0 },
      { title: 'Add red-team suite to nightly CI', status: 'done', priority: 'high', assignee: 'ashley', dueInDays: -30, estimate: 3, decision: 'eval-gate', labels: ['safety'] },
    ],
    meeting: {
      title: 'Agent weekly - cost and billing scope',
      attendees: ['Ryan Mitchell', 'Ashley Cooper'],
      daysAgo: 2,
      area: 'launch',
      transcript: `Ashley Cooper: Cost per resolved ticket is trending down with the token budget, we're at 38 cents on the test group.
Ryan Mitchell: Good. Accuracy?
Ashley Cooper: Still 87.5% on the eval set, inside the limit.
Ryan Mitchell: We decided to keep the 6k budget and expand the test to 40% of tickets next week.
Ashley Cooper: We assume billing tickets will need a slightly larger budget because the histories are longer.
Ryan Mitchell: I'll write the scope doc for read-only billing questions by Thursday.
Ashley Cooper: I'll set up a separate eval set of 100 billing tickets.
Ryan Mitchell: Should refunds ever be in scope, or do we hand those off forever?`,
    },
  },
  'pm-saas': {
    tasks: [
      { title: 'Batch search index updates per project', status: 'in_progress', priority: 'urgent', assignee: 'chris', dueInDays: 2, estimate: 5, decision: 'search-cluster', assumption: 'search-latency', labels: ['performance'] },
      { title: 'Large-workspace search latency dashboard', status: 'todo', priority: 'high', assignee: 'natalie', dueInDays: 6, estimate: 2, decision: 'search-cluster', labels: ['performance'] },
      { title: 'Default 30-day trial for teams over 20 seats', status: 'in_review', priority: 'high', assignee: 'natalie', dueInDays: 3, estimate: 3, decision: 'trial-14', assumption: 'trial-length', labels: ['growth'] },
      { title: 'Calendar sync conflict rules for moved meetings', status: 'in_progress', priority: 'medium', assignee: 'natalie', dueInDays: 9, estimate: 5, decision: 'calendar-first', experiment: 'calendar-beta', labels: ['integrations'] },
      { title: 'Guest access permission model', status: 'backlog', priority: 'medium', assignee: 'chris', dueInDays: 40, estimate: 8, decision: 'guest-access', assumption: 'guest-seats', labels: ['collab'] },
      { title: 'Presence avatars on task descriptions', status: 'done', priority: 'low', assignee: 'brandon', dueInDays: -45, estimate: 2, decision: 'coedit', labels: ['collab'] },
      { title: 'Chat integration discovery interviews', status: 'todo', priority: 'low', assignee: 'brandon', dueInDays: 21, estimate: 2, decision: 'calendar-first', assumption: 'calendar-demand', labels: ['research'] },
    ],
    meeting: {
      title: 'Growth sync - trial length for large teams',
      attendees: ['Chris Walker', 'Natalie Reed', 'Danielle Ross'],
      daysAgo: 4,
      area: 'trials',
      transcript: `Natalie Reed: The cohort review shows large teams convert at 9% on 14-day trials versus 13% on 30-day.
Danielle Ross: And only a third of them ask sales for the extension, most just churn quietly.
Chris Walker: We decided to give teams over 20 seats a 30-day trial by default and keep 14 days for everyone else.
Natalie Reed: We assume seat count at signup is a good enough proxy for team size.
Danielle Ross: I'll update the sales playbook so reps stop offering manual extensions.
Natalie Reed: I'll ship the seat-based trial rule behind a flag by next Wednesday.
Chris Walker: What about teams that start small and add seats during the trial?`,
    },
  },
  billing: {
    tasks: [
      { title: 'Spread retries across a 6-hour window per issuer', status: 'in_progress', priority: 'urgent', assignee: 'justin', dueInDays: 1, estimate: 5, decision: 'smart-retries', assumption: 'retry-safe', experiment: 'retry-spread', labels: ['recovery'] },
      { title: 'In-app card update banner', status: 'todo', priority: 'high', assignee: 'justin', dueInDays: 10, estimate: 3, decision: 'smart-retries', assumption: 'card-email', labels: ['recovery'] },
      { title: 'Interview five more enterprise merchants on reconciliation', status: 'in_progress', priority: 'medium', assignee: 'amanda', dueInDays: 8, estimate: 2, decision: 'recon-report', assumption: 'recon-demand', experiment: 'recon-pilot', labels: ['research'] },
      { title: 'Reconciliation export prototype on the new ledger', status: 'backlog', priority: 'medium', assignee: 'justin', dueInDays: 35, estimate: 8, decision: 'recon-report', labels: ['payouts'], blockedBy: 2 },
      { title: 'Show next payout date on the dashboard', status: 'done', priority: 'medium', assignee: 'justin', dueInDays: -15, estimate: 2, decision: 'daily-payouts', labels: ['payouts'] },
      { title: 'Buyer-language PDF invoices', status: 'in_review', priority: 'low', assignee: 'amanda', dueInDays: 5, estimate: 3, decision: 'eu-invoices', labels: ['tax'] },
    ],
    meeting: {
      title: 'Revenue recovery standup',
      attendees: ['Kimberly Ward', 'Justin Cole', 'Amanda Gray'],
      daysAgo: 1,
      area: 'dunning',
      transcript: `Justin Cole: Approval on retries for the two flagged issuers is back up to 41% since we started spreading them out.
Kimberly Ward: Still short of 45, but heading the right way.
Amanda Gray: Support tickets about surprise cancellations dropped too.
Kimberly Ward: We decided to roll the 6-hour spread out to all issuers once approval passes 45% for a full week.
Justin Cole: We assume the in-app banner will get more card updates than email, since open rates are fine but nobody acts.
Amanda Gray: I'll draft the banner copy and send it to Justin by tomorrow.
Justin Cole: I'll add issuer-level approval charts to the recovery dashboard.
Kimberly Ward: Do we need to tell merchants their retry schedule changed?`,
    },
  },
}

/**
 * Cycles for each demo: two finished cycles (for velocity), the current one
 * (for burndown) and the next one. `history` are tasks finished in the past
 * cycles; `comments` are short threads, `@key` becomes an @mention.
 */
export interface DemoPlanning {
  goals: [string, string, string, string]
  history: [string[], string[]]
  comments: { on: 'task' | 'decision'; title: string; thread: { by: string; text: string }[] }[]
}

export const DEMO_PLANNING: Record<Pack['key'], DemoPlanning> = {
  saas: {
    goals: ['Usage pricing launch clean-up', 'Onboarding: first dashboard in a day', 'Fixed-price pilot ready for enterprise renewals', 'SOC 2 observation window and SCIM'],
    history: [
      ['Usage meter on the account page', 'Overage email copy', 'Billing FAQ for usage pricing', 'Sales one-pager for usage plans'],
      ['Connection helper A/B test setup', 'Sample dashboard template', 'Warehouse error messages in plain English'],
    ],
    comments: [
      { on: 'task', title: 'Draft fixed-price plan allowance options', thread: [
        { by: 'jake', text: '@emily do we cap seats in the fixed plan, or only events? Two of the pilot accounts asked.' },
        { by: 'emily', text: 'Events only for the pilot. Seat caps were the top complaint in the churn interviews. @jake can you add that to the pilot brief?' },
      ] },
      { on: 'decision', title: 'Move from per-seat to usage-based pricing', thread: [{ by: 'jake', text: '@emily the new survey says 54% of enterprise buyers want a flat annual fee. Worth revisiting before renewals?' }] },
    ],
  },
  'ai-agent': {
    goals: ['Eval harness in CI', 'Help-center freshness', 'Token budget rollout', 'Billing intents (read-only)'],
    history: [
      ['Nightly eval job', 'Eval dashboard v1', 'Prompt-injection test cases'],
      ['Stale article detector', 'Article owner field', 'Answer citation links in the widget'],
    ],
    comments: [
      { on: 'task', title: 'Roll the 6k token budget out behind a flag', thread: [
        { by: 'ryan', text: '@ashley what accuracy drop are we willing to accept before we roll back?' },
        { by: 'ashley', text: 'Anything over 2 points on the eval set. The flag flips back automatically if the nightly check fails.' },
      ] },
    ],
  },
  'pm-saas': {
    goals: ['Task presence and comments', 'Trial experiment for large teams', 'Search speed for large workspaces', 'Guest access'],
    history: [
      ['Presence service load test', 'Comment threading UI', 'Mentions in task descriptions'],
      ['Trial length experiment setup', 'Seat-count segment in analytics', 'Trial reminder emails'],
    ],
    comments: [
      { on: 'task', title: 'Batch search index updates per project', thread: [
        { by: 'natalie', text: '@chris the latency dashboard will be ready Thursday, so we can measure this before and after.' },
        { by: 'chris', text: 'Great, I will hold the rollout until we have a baseline.' },
      ] },
    ],
  },
  billing: {
    goals: ['Payout visibility', 'Dunning v2', 'Failed-payment recovery', 'Reconciliation on the new ledger'],
    history: [
      ['Payout schedule API', 'Payout date email', 'Payout calendar export'],
      ['Retry schedule config', 'Issuer decline code mapping', 'Card updater integration'],
    ],
    comments: [
      { on: 'task', title: 'Spread retries across a 6-hour window per issuer', thread: [
        { by: 'kim', text: '@justin please check with the issuer team that 6 hours does not trip their velocity rules.' },
        { by: 'justin', text: 'Confirmed for the top three issuers. The rest default to 3 hours until we hear back.' },
      ] },
    ],
  },
}
