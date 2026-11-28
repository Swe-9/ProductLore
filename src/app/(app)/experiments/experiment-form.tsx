'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { saveExperimentAction } from '@/app/actions/workspace'
import { ActionForm, SubmitButton } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'

type Metric = { name: string; unit: string; direction: string; baseline: number | null; predicted: number | null; actual: number | null }

export function ExperimentForm({
  experiment,
  metrics,
  members,
  areas,
  decisions,
  currentUserId,
}: {
  experiment?: { id: string; title: string; kind: string; hypothesis: string; status: string; start_date: string | null; end_date: string | null; owner_id: string | null; decision_id: string | null; area_id: string | null; notes: string }
  metrics?: Metric[]
  members: { id: string; name: string }[]
  areas: { id: string; name: string }[]
  decisions: { id: string; title: string }[]
  currentUserId: string
}) {
  const [rows, setRows] = useState<Metric[]>(metrics?.length ? metrics : [{ name: '', unit: '%', direction: 'increase', baseline: null, predicted: null, actual: null }])
  const v = (n: number | null) => (n === null || n === undefined ? '' : String(n))
  return (
    <ActionForm action={saveExperimentAction} className="flex flex-col gap-6">
      {experiment ? <input type="hidden" name="id" value={experiment.id} /> : null}
      <Card>
        <CardContent className="grid gap-4 p-5 md:grid-cols-2">
          <Field label="Title" className="md:col-span-2">
            <Input name="title" defaultValue={experiment?.title} required minLength={3} maxLength={200} />
          </Field>
          <Field label="Hypothesis" className="md:col-span-2">
            <Textarea name="hypothesis" defaultValue={experiment?.hypothesis} rows={2} placeholder="If we…, then… because…" />
          </Field>
          <Field label="Type">
            <Select name="kind" defaultValue={experiment?.kind ?? 'experiment'}>
              <option value="experiment">Experiment</option>
              <option value="launch">Launch</option>
            </Select>
          </Field>
          <Field label="Status">
            <Select name="status" defaultValue={experiment?.status ?? 'running'}>
              <option value="planned">Planned</option>
              <option value="running">Running</option>
              <option value="completed">Completed</option>
            </Select>
          </Field>
          <Field label="Start">
            <Input type="date" name="startDate" defaultValue={experiment?.start_date ?? ''} />
          </Field>
          <Field label="End">
            <Input type="date" name="endDate" defaultValue={experiment?.end_date ?? ''} />
          </Field>
          <Field label="Owner">
            <Select name="ownerId" defaultValue={experiment?.owner_id ?? currentUserId}>
              <option value="">No owner</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Product area">
            <Select name="areaId" defaultValue={experiment?.area_id ?? ''}>
              <option value="">None</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Related decision" className="md:col-span-2">
            <Select name="decisionId" defaultValue={experiment?.decision_id ?? ''}>
              <option value="">None</option>
              {decisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notes / observations" hint="Used as evidence when drafting the retro." className="md:col-span-2">
            <Textarea name="notes" defaultValue={experiment?.notes} rows={3} />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Metrics: predicted vs actual</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { name: '', unit: '', direction: 'increase', baseline: null, predicted: null, actual: null }])}>
            <Plus /> Add metric
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <div className="hidden grid-cols-[2fr_0.6fr_1fr_0.8fr_0.8fr_0.8fr_auto] gap-2 text-xs font-medium text-muted-foreground md:grid">
            <span>Metric</span>
            <span>Unit</span>
            <span>Goal</span>
            <span>Baseline</span>
            <span>Predicted</span>
            <span>Actual</span>
            <span />
          </div>
          {rows.map((m, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_0.6fr_1fr_0.8fr_0.8fr_0.8fr_auto]">
              <Input name="metricName" defaultValue={m.name} placeholder="Week-one activation" className="col-span-2 md:col-span-1" />
              <Input name="metricUnit" defaultValue={m.unit} placeholder="%" />
              <Select name="metricDirection" defaultValue={m.direction}>
                <option value="increase">Increase</option>
                <option value="decrease">Decrease</option>
              </Select>
              <Input name="metricBaseline" type="number" step="any" defaultValue={v(m.baseline)} placeholder="Baseline" />
              <Input name="metricPredicted" type="number" step="any" defaultValue={v(m.predicted)} placeholder="Predicted" />
              <Input name="metricActual" type="number" step="any" defaultValue={v(m.actual)} placeholder="Actual" />
              <Button type="button" variant="ghost" size="icon" aria-label="Remove metric" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="flex justify-end">
        <SubmitButton>{experiment ? 'Save' : 'Create'}</SubmitButton>
      </div>
    </ActionForm>
  )
}
