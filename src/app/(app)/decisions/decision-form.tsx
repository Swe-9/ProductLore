'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { saveDecisionAction } from '@/app/actions/workspace'
import { ActionForm, SubmitButton } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { isoDateFromNow } from '@/lib/utils'

interface Option {
  title: string
  description?: string
  pros?: string
  cons?: string
}

export interface DecisionFormProps {
  decision?: {
    id: string
    title: string
    context: string
    options: Option[]
    choice: string
    rationale: string
    owner_id: string | null
    decided_at: string | null
    area_id: string | null
    status: string
    assumptionIds: string[]
  }
  members: { id: string; name: string }[]
  areas: { id: string; name: string }[]
  assumptions: { id: string; statement: string }[]
  currentUserId: string
}

export function DecisionForm({ decision, members, areas, assumptions, currentUserId }: DecisionFormProps) {
  const [options, setOptions] = useState<Option[]>(decision?.options.length ? decision.options : [{ title: '' }, { title: '' }])
  const today = isoDateFromNow(0)
  return (
    <ActionForm action={saveDecisionAction} className="flex flex-col gap-6">
      {decision ? <input type="hidden" name="id" value={decision.id} /> : null}
      <Card>
        <CardHeader>
          <CardTitle>Decision</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field label="Title" className="md:col-span-2">
            <Input name="title" defaultValue={decision?.title} required minLength={3} maxLength={200} placeholder="Move from per-seat to usage-based pricing" />
          </Field>
          <Field label="Context" hint="What problem or situation prompted this decision?" className="md:col-span-2">
            <Textarea name="context" defaultValue={decision?.context} rows={4} />
          </Field>
          <Field label="Owner">
            <Select name="ownerId" defaultValue={decision?.owner_id ?? currentUserId}>
              <option value="">No owner</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Decision date">
            <Input name="decidedAt" type="date" defaultValue={decision?.decided_at ?? today} />
          </Field>
          <Field label="Product area">
            <Select name="areaId" defaultValue={decision?.area_id ?? ''}>
              <option value="">None</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select name="status" defaultValue={decision?.status ?? 'decided'}>
              <option value="proposed">Proposed</option>
              <option value="decided">Decided</option>
              <option value="revisit">Revisit</option>
              <option value="superseded">Superseded</option>
            </Select>
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Options considered</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={() => setOptions([...options, { title: '' }])} disabled={options.length >= 12}>
            <Plus /> Add option
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {options.map((o, i) => (
            <div key={i} className="grid gap-2 rounded-lg border p-3 md:grid-cols-2">
              <div className="flex gap-2 md:col-span-2">
                <Input name="optionTitle" defaultValue={o.title} placeholder={`Option ${i + 1}`} />
                <Button type="button" variant="ghost" size="icon" aria-label="Remove option" onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
              <Textarea name="optionDescription" defaultValue={o.description} placeholder="Description" rows={2} className="md:col-span-2" />
              <Input name="optionPros" defaultValue={o.pros} placeholder="Pros" />
              <Input name="optionCons" defaultValue={o.cons} placeholder="Cons" />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Choice &amp; rationale</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Field label="Choice">
            <Textarea name="choice" defaultValue={decision?.choice} rows={2} />
          </Field>
          <Field label="Rationale" hint="Why this option? This is what future PMs will ask about.">
            <Textarea name="rationale" defaultValue={decision?.rationale} rows={4} />
          </Field>
          <Field label="Linked assumptions" hint="The decision depends on these being true. Hold Cmd/Ctrl to select several.">
            <select name="assumptionIds" multiple defaultValue={decision?.assumptionIds ?? []} className="min-h-28 rounded-md border bg-card p-2 text-sm">
              {assumptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.statement}
                </option>
              ))}
            </select>
          </Field>
        </CardContent>
      </Card>
      <div className="flex justify-end">
        <SubmitButton>{decision ? 'Save changes' : 'Log decision'}</SubmitButton>
      </div>
    </ActionForm>
  )
}
