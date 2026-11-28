import Link from 'next/link'
import { ExternalLink, X } from 'lucide-react'
import { linkEvidenceAction, unlinkEvidenceAction } from '@/app/actions/workspace'
import { SourceTypeBadge } from '@/components/claims'
import { ActionForm, SubmitButton } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/input'
import type { EvidenceRow } from '@/lib/queries'

export function EvidencePanel({
  target,
  targetId,
  evidence,
  documents,
  canEdit,
}: {
  target: 'decision' | 'assumption'
  targetId: string
  evidence: EvidenceRow[]
  documents: { id: string; title: string; source_type: string }[]
  canEdit: boolean
}) {
  const path = `/${target}s/${targetId}`
  return (
    <Card>
      <CardHeader>
        <CardTitle>Evidence</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {evidence.length === 0 ? <p className="text-sm text-muted-foreground">No evidence linked yet.</p> : null}
        {evidence.map((e) => (
          <div key={e.id} className="flex items-start justify-between gap-2 rounded-lg border p-3 text-sm">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <SourceTypeBadge type={e.source_type} />
                <Badge variant={e.stance === 'contradicts' ? 'destructive' : e.stance === 'supports' ? 'success' : 'muted'}>{e.stance}</Badge>
              </div>
              <Link href={`/sources/${e.document_id}`} className="mt-1 block truncate font-medium hover:text-primary">
                {e.title}
              </Link>
              {e.note ? <p className="text-xs text-muted-foreground">{e.note}</p> : null}
              {e.url ? (
                <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                  Open original <ExternalLink className="size-3" />
                </a>
              ) : null}
            </div>
            {canEdit ? (
              <form action={unlinkEvidenceAction}>
                <input type="hidden" name="id" value={e.id} />
                <input type="hidden" name="path" value={path} />
                <Button size="icon" variant="ghost" type="submit" aria-label="Unlink evidence">
                  <X />
                </Button>
              </form>
            ) : null}
          </div>
        ))}
        {canEdit && documents.length > 0 ? (
          <ActionForm action={linkEvidenceAction} className="flex flex-col gap-2 border-t pt-3" resetOnSuccess>
            <input type="hidden" name="target" value={target} />
            <input type="hidden" name="targetId" value={targetId} />
            <Select name="documentId" required defaultValue="">
              <option value="" disabled>
                Link a source…
              </option>
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  [{d.source_type}] {d.title}
                </option>
              ))}
            </Select>
            <div className="flex gap-2">
              <Select name="stance" defaultValue="supports" className="w-36">
                <option value="supports">Supports</option>
                <option value="contradicts">Contradicts</option>
                <option value="context">Context</option>
              </Select>
              <Input name="note" placeholder="Note (optional)" maxLength={1000} />
              <SubmitButton size="sm" variant="outline" className="h-9">
                Link
              </SubmitButton>
            </div>
          </ActionForm>
        ) : null}
      </CardContent>
    </Card>
  )
}
