import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
      <h2 className="text-lg font-semibold">Not found</h2>
      <p className="text-sm text-muted-foreground">This record does not exist, or it belongs to a workspace you are not a member of.</p>
      <Link href="/dashboard" className="text-sm text-primary hover:underline">
        Back to overview
      </Link>
    </div>
  )
}
