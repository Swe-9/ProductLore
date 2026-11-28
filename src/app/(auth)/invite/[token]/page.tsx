import Link from 'next/link'
import { acceptInviteAction } from '@/app/actions/auth'
import { ActionForm, SubmitButton } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getSessionUser } from '@/lib/auth/session'

export const metadata = { title: 'Invitation' }

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const user = await getSessionUser()
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">You have been invited to a Productlore workspace</CardTitle>
        <CardDescription>{user ? `Signed in as ${user.email}.` : 'Sign in or create an account with the invited email address.'}</CardDescription>
      </CardHeader>
      <CardContent>
        {user ? (
          <ActionForm action={acceptInviteAction}>
            <input type="hidden" name="token" value={token} />
            <SubmitButton className="w-full">Accept invitation</SubmitButton>
          </ActionForm>
        ) : (
          <div className="flex gap-2">
            <Button asChild className="flex-1">
              <Link href={`/signup?invite=${encodeURIComponent(token)}`}>Create account</Link>
            </Button>
            <Button asChild variant="outline" className="flex-1">
              <Link href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}>Sign in</Link>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
