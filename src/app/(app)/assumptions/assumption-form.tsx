'use client'

import { useRef, useState, useTransition } from 'react'
import { Sparkles } from 'lucide-react'
import { suggestSignalsAction } from '@/app/actions/assist'
import { saveAssumptionAction } from '@/app/actions/workspace'
import { ActionForm, SubmitButton } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { isoDateFromNow } from '@/lib/utils'

export function AssumptionForm({
  assumption,
  members,
  areas,
  currentUserId,
  reviewCadenceDays = 90,
}: {
  assumption?: { id: string; statement: string; owner_id: string | null; confidence: number; review_date: string; invalidation_signals: string[]; area_id: string | null; status: string }
  members: { id: string; name: string }[]
  areas: { id: string; name: string }[]
  currentUserId: string
  reviewCadenceDays?: number
}) {
  const [conf, setConf] = useState(Math.round((assumption?.confidence ?? 0.7) * 100))
  const [signals, setSignals] = useState(assumption?.invalidation_signals.join('\n') ?? '')
  const [suggesting, startSuggest] = useTransition()
  const [suggestNote, setSuggestNote] = useState<string | null>(null)
  const statementRef = useRef<HTMLTextAreaElement>(null)
  const defaultReview = isoDateFromNow(reviewCadenceDays)

  const suggest = () => {
    const fd = new FormData()
    fd.set('statement', statementRef.current?.value ?? '')
    startSuggest(async () => {
      const r = await suggestSignalsAction({}, fd)
      if (r.error) return setSuggestNote(r.error)
      const existing = new Set(signals.split('\n').map((s) => s.trim().toLowerCase()).filter(Boolean))
      const added = (r.signals ?? []).filter((s) => !existing.has(s.toLowerCase()))
      setSignals([signals.trim(), ...added].filter(Boolean).join('\n'))
      setSuggestNote(added.length ? `Added ${added.length} suggestion(s) from ${r.provider}. Edit or delete before saving.` : 'No new suggestions.')
    })
  }
  return (
    <ActionForm action={saveAssumptionAction}>
      {assumption ? <input type="hidden" name="id" value={assumption.id} /> : null}
      <Card>
        <CardContent className="grid gap-4 p-5 md:grid-cols-2">
          <Field label="Statement" hint="Phrase it as something that could turn out to be false." className="md:col-span-2">
            <Textarea ref={statementRef} name="statement" defaultValue={assumption?.statement} required minLength={5} maxLength={500} rows={2} placeholder="Enterprise buyers prefer usage-based billing." />
          </Field>
          <Field label={`Confidence: ${conf}%`}>
            <input type="range" name="confidence" min={0} max={100} step={5} value={conf} onChange={(e) => setConf(Number(e.target.value))} className="accent-[var(--primary)]" />
          </Field>
          <Field label="Review date">
            <Input type="date" name="reviewDate" defaultValue={assumption?.review_date ?? defaultReview} required />
          </Field>
          <Field label="Owner" hint="Notified when the watcher flags this assumption.">
            <Select name="ownerId" defaultValue={assumption?.owner_id ?? currentUserId}>
              <option value="">No owner</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Product area">
            <Select name="areaId" defaultValue={assumption?.area_id ?? ''}>
              <option value="">None</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-col gap-1.5 md:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Invalidation signals</span>
              <Button type="button" size="sm" variant="ghost" onClick={suggest} disabled={suggesting}>
                <Sparkles /> {suggesting ? 'Thinking…' : 'Suggest signals'}
              </Button>
            </div>
            <Textarea
              name="invalidationSignals"
              value={signals}
              onChange={(e) => setSignals(e.target.value)}
              rows={4}
              placeholder={'enterprise buyers prefer a flat annual fee\nprocurement asks for fixed-price contracts'}
            />
            <span className="text-xs text-muted-foreground">{suggestNote ?? 'One per line. What evidence would prove this wrong? The watcher looks for these in new data.'}</span>
          </div>
          {assumption ? (
            <Field label="Status">
              <Select name="status" defaultValue={assumption.status}>
                <option value="active">Active</option>
                <option value="at_risk">At risk</option>
                <option value="validated">Validated</option>
                <option value="invalidated">Invalidated</option>
              </Select>
            </Field>
          ) : null}
          <div className="flex items-end justify-end md:col-span-2">
            <SubmitButton>{assumption ? 'Save' : 'Create assumption'}</SubmitButton>
          </div>
        </CardContent>
      </Card>
    </ActionForm>
  )
}
