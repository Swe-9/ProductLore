import { createWorkspaceAction } from '@/app/actions/auth'
import { ActionForm, SubmitButton } from '@/components/form'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/input'
import { requireUser } from '@/lib/auth/session'

export const metadata = { title: 'Create workspace' }

export default async function OnboardingPage() {
  const user = await requireUser()
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Hi {user.name}, create a workspace</CardTitle>
        <CardDescription>You are not a member of any workspace yet. Create one, or ask a teammate for an invitation link.</CardDescription>
      </CardHeader>
      <CardContent>
        <ActionForm action={createWorkspaceAction} className="flex flex-col gap-4">
          <Field label="Workspace name">
            <Input name="workspaceName" required maxLength={120} />
          </Field>
          <SubmitButton>Create workspace</SubmitButton>
        </ActionForm>
      </CardContent>
    </Card>
  )
}
