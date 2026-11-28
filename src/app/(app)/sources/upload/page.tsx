import { UploadIcon } from 'lucide-react'
import { uploadDocumentAction } from '@/app/actions/workspace'
import { ActionForm, SubmitButton } from '@/components/form'
import { Card, CardContent } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/misc'
import { pageTx } from '@/lib/auth/session'
import { listAreas } from '@/lib/queries'
import { DropFile } from './drop-file'

export const metadata = { title: 'Add source' }

export default async function UploadPage() {
  const areas = await pageTx('editor', (c) => listAreas(c))
  return (
    <>
      <PageHeader icon={UploadIcon} title="Add a source" description="Upload a PDF, Word doc, spreadsheet, CSV or screenshot, or paste a Slack thread, doc or ticket. Everything is screened for prompt injection before indexing." />
      <ActionForm action={uploadDocumentAction}>
        <Card>
          <CardContent className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Title" className="md:col-span-2">
              <Input name="title" maxLength={300} placeholder="Slack #pricing - thread about enterprise contracts" />
            </Field>
            <Field label="Source type">
              <Select name="sourceType" defaultValue="upload">
                <option value="upload">Upload / other</option>
                <option value="slack">Slack export</option>
                <option value="gdrive">Google Drive doc</option>
                <option value="jira">Jira ticket</option>
                <option value="linear">Linear export (CSV)</option>
                <option value="notion">Notion export (Markdown / HTML)</option>
                <option value="confluence">Confluence export (HTML / Word)</option>
                <option value="meeting">Meeting notes / transcript</option>
              </Select>
            </Field>
            <Field label="Product area">
              <Select name="areaId" defaultValue="">
                <option value="">None</option>
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Original URL (optional)">
              <Input name="url" type="url" placeholder="https://…" />
            </Field>
            <Field label="Author (optional)">
              <Input name="author" maxLength={200} />
            </Field>
            <Field label="Source date (optional)">
              <Input name="sourceDate" type="date" />
            </Field>
            <div className="md:col-span-2">
              <DropFile />
            </div>
            <Field label="Or paste content (also used as the caption for images)" className="md:col-span-2">
              <Textarea name="content" rows={8} maxLength={500000} placeholder="Paste a Slack thread, meeting notes or a ticket…" />
            </Field>
            <div className="flex justify-end md:col-span-2">
              <SubmitButton pendingText="Ingesting…">Ingest</SubmitButton>
            </div>
          </CardContent>
        </Card>
      </ActionForm>
    </>
  )
}
