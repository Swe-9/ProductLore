import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getWorkspaceContext, tenantOf } from '@/lib/auth/session'
import { withTenant } from '@/lib/db'
import { audit } from '@/lib/services/audit'
import { decisionMarkdown, exportTable, markdownToHtml, toCsv, workspaceBackup } from '@/lib/services/export'

export const dynamic = 'force-dynamic'

const q = z.object({
  format: z.enum(['csv', 'md', 'json', 'html']),
  what: z.enum(['decisions', 'assumptions', 'experiments', 'tasks', 'sources', 'decision', 'workspace']),
  id: z.string().uuid().optional(),
})

const PRINT_CSS = `body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#111;max-width:760px;margin:40px auto;padding:0 24px}
h1{font-size:26px;margin:0 0 8px}h2{font-size:20px;margin:32px 0 8px;border-bottom:1px solid #e5e5e5;padding-bottom:4px}h3{font-size:15px;margin:18px 0 4px;color:#444}
ul{padding-left:20px}li{margin:2px 0}a{color:#d9532e}hr{border:0;border-top:1px solid #e5e5e5;margin:28px 0}.meta{color:#666;font-size:12px;margin-bottom:24px}
@media print{body{margin:0}.noprint{display:none}}`

/** Downloads for members (RLS-scoped). GET /api/export?format=csv&what=decisions */
export async function GET(req: Request) {
  const ctx = await getWorkspaceContext()
  if (!ctx) return new NextResponse('Sign in first', { status: 401 })
  const parsed = q.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return new NextResponse('Bad request', { status: 400 })
  const { format, what, id } = parsed.data
  const slug = ctx.workspace.slug
  const date = new Date().toISOString().slice(0, 10)
  const file = (name: string, ext: string) => `attachment; filename="${`${slug}-${name}-${date}`.replace(/[^\w.-]/g, '_')}.${ext}"`

  return withTenant(tenantOf(ctx), async (c) => {
    await audit(c, { workspaceId: ctx.workspace.id, actorId: ctx.user.id, action: 'export.downloaded', entity: 'workspace', entityId: ctx.workspace.id, data: { format, what, id: id ?? null } })
    if (format === 'csv' && what !== 'decision' && what !== 'workspace') {
      const rows = await exportTable(c, what)
      return new NextResponse(`\uFEFF${toCsv(rows)}`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': file(what, 'csv') } })
    }
    if (format === 'json' && what === 'workspace') {
      return new NextResponse(JSON.stringify(await workspaceBackup(c), null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': file('backup', 'json') } })
    }
    if ((format === 'md' || format === 'html') && (what === 'decision' || what === 'decisions')) {
      const r = await decisionMarkdown(c, what === 'decision' ? (id ?? null) : null)
      if (!r) return new NextResponse('Not found', { status: 404 })
      if (format === 'md') return new NextResponse(r.md, { headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': file(what === 'decision' ? 'decision' : 'decision-log', 'md') } })
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${r.title.replace(/[<>&"]/g, '')}</title><style>${PRINT_CSS}</style></head><body>
<p class="noprint" style="background:#fff3e6;padding:10px 14px;border-radius:8px;font-size:13px">Use your browser's <b>Print → Save as PDF</b> to save this page as a PDF.</p>
<div class="meta">${ctx.workspace.name.replace(/[<>&"]/g, '')} · exported ${date} from Productlore</div>
${markdownToHtml(r.md)}
<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),300))</script></body></html>`
      return new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" } })
    }
    return new NextResponse('Unsupported export', { status: 400 })
  })
}
