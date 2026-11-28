import { AskClient } from './ask-client'
import { MessageCircleQuestion } from 'lucide-react'
import { PageHeader } from '@/components/ui/misc'
import { providerLabel } from '@/lib/ai/llm'
import { llmFor } from '@/lib/ai/policy'
import { hasRole, tenantTx } from '@/lib/auth/session'
import { many, maybeOne } from '@/lib/db'
import { listAreas } from '@/lib/queries'
import { questionHistory } from '@/lib/services/qa'

export const metadata = { title: 'Ask why' }

/** "Ship SAML SSO before…" -> "Why did we ship SAML SSO before…?" */
function asWhy(title: string): string {
  const t = title.replace(/[.?!]+$/, '').trim()
  return `Why did we ${t.charAt(0).toLowerCase()}${t.slice(1)}?`
}

export default async function AskPage({ searchParams }: { searchParams: Promise<{ q?: string; focus?: string; run?: string }> }) {
  const { q, focus, run } = await searchParams
  const data = await tenantTx('viewer', async (c, ctx) => {
    const recent = await many<{ title: string }>(c, `select title from decisions order by decided_at desc nulls last, created_at desc limit 3`)
    const counts = await maybeOne<{ n: number }>(c, `select (select count(*) from chunks)::int as n`)
    return {
      areas: await listAreas(c),
      provider: providerLabel(await llmFor(c, ctx.workspace.id)),
      history: await questionHistory(c, 12),
      examples: recent.map((d) => asWhy(d.title)),
      empty: (counts?.n ?? 0) === 0,
      canEdit: hasRole(ctx.role, 'editor'),
    }
  })
  return (
    <>
      <PageHeader
        icon={MessageCircleQuestion}
        title="Ask why"
        description="Grounded answers from your Slack, Google Drive, Jira and decision log. Every claim is cited with a verbatim quote."
      />
      <AskClient
        areas={data.areas.map((a) => ({ id: a.id, name: a.name }))}
        initialQuestion={q ?? ''}
        provider={data.provider}
        examples={data.examples}
        history={data.history}
        autoFocus={focus === '1' || !q}
        autoRun={run === '1' && Boolean(q)}
        emptyWorkspace={data.empty}
        canEdit={data.canEdit}
      />
    </>
  )
}
