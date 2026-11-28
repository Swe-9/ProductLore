import Link from 'next/link'

export default function Forbidden() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
      <h2 className="text-lg font-semibold">You don&apos;t have access to this page</h2>
      <p className="max-w-md text-sm text-muted-foreground">Your role in this workspace is read-only. Ask a workspace admin for editor access.</p>
      <Link href="/dashboard" className="text-sm text-primary hover:underline">
        Back to overview
      </Link>
    </div>
  )
}
